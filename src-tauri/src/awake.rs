use std::sync::Mutex;

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Default, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setting {
    enabled: bool,
    on_battery: bool,
    #[serde(default)]
    while_waiting: bool,
}

#[derive(Default)]
struct Power {
    setting: Setting,
    working: bool,
    /// A loop sleeps until its next pass.
    waiting: bool,
    unplugged: bool,
    held: Option<request::Request>,
}

impl Power {
    fn wanted(&self) -> bool {
        let busy = self.working || (self.waiting && self.setting.while_waiting);
        busy && self.setting.enabled && (self.setting.on_battery || !self.unplugged)
    }

    fn settle(&mut self) {
        if !self.wanted() {
            self.held = None;
        } else if self.held.is_none() {
            match request::Request::new() {
                Ok(request) => self.held = Some(request),
                Err(error) => log_error!("[awake] could not keep the PC awake: {error}"),
            }
        }
    }
}

#[derive(Default)]
pub struct Awake(Mutex<Power>);

impl Awake {
    fn change(&self, edit: impl FnOnce(&mut Power)) {
        let mut power = self.0.lock().unwrap();
        edit(&mut power);
        power.settle();
    }
}

#[tauri::command]
pub fn set_keep_awake(setting: Setting, awake: State<'_, Awake>) {
    awake.change(|power| power.setting = setting);
}

#[tauri::command]
pub fn set_loop_waiting(waiting: bool, awake: State<'_, Awake>) {
    awake.change(|power| power.waiting = waiting);
}

pub fn set_working(app: &AppHandle, working: bool) {
    app.state::<Awake>().change(|power| power.working = working);
}

pub fn watch_battery(app: &AppHandle) {
    let app = app.clone();
    let watched = request::on_power_source(move |unplugged| {
        app.state::<Awake>()
            .change(|power| power.unplugged = unplugged);
    });
    if let Err(error) = watched {
        log_error!("[awake] could not follow the power source: {error}");
    }
}

#[cfg(windows)]
mod request {
    use std::ffi::c_void;

    use windows::{
        Win32::{
            Foundation::HANDLE,
            System::{
                Power::{
                    DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, POWERBROADCAST_SETTING, PowerClearRequest,
                    PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
                    PowerSettingRegisterNotification,
                },
                SystemServices::{GUID_ACDC_POWER_SOURCE, POWER_REQUEST_CONTEXT_VERSION},
                Threading::{
                    POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
                },
            },
            UI::WindowsAndMessaging::{DEVICE_NOTIFY_CALLBACK, PBT_POWERSETTINGCHANGE},
        },
        core::{Owned, PWSTR, Result, w},
    };

    /// Keeps the PC from sleeping until dropped. The screen can still turn off.
    pub struct Request(Owned<HANDLE>);

    // A power request belongs to the process, not to the thread that made it.
    unsafe impl Send for Request {}

    impl Request {
        pub fn new() -> Result<Self> {
            let context = REASON_CONTEXT {
                Version: POWER_REQUEST_CONTEXT_VERSION,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 {
                    SimpleReasonString: PWSTR(w!("Agents are working in Tenhand").0.cast_mut()),
                },
            };
            let handle = unsafe { Owned::new(PowerCreateRequest(&context)?) };
            unsafe { PowerSetRequest(*handle, PowerRequestSystemRequired)? };
            Ok(Self(handle))
        }
    }

    impl Drop for Request {
        fn drop(&mut self) {
            let _ = unsafe { PowerClearRequest(*self.0, PowerRequestSystemRequired) };
        }
    }

    type Listener = Box<dyn Fn(bool) + Send + Sync>;

    /// Tells right away whether the PC runs on battery, and again each time that changes.
    pub fn on_power_source(tell: impl Fn(bool) + Send + Sync + 'static) -> Result<()> {
        // Listened to until Tenhand ends, so neither the listener nor the registration is freed.
        let listener: Listener = Box::new(tell);
        let listener: &'static Listener = Box::leak(Box::new(listener));
        let mut subscription = DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
            Callback: Some(changed),
            Context: std::ptr::from_ref(listener).cast_mut().cast(),
        };
        let mut registration = std::ptr::null_mut();
        unsafe {
            PowerSettingRegisterNotification(
                &GUID_ACDC_POWER_SOURCE,
                DEVICE_NOTIFY_CALLBACK,
                HANDLE((&raw mut subscription).cast()),
                &mut registration,
            )
        }
        .ok()
    }

    unsafe extern "system" fn changed(
        context: *const c_void,
        event: u32,
        setting: *const c_void,
    ) -> u32 {
        if event == PBT_POWERSETTINGCHANGE && !setting.is_null() {
            let listener = unsafe { &*context.cast::<Listener>() };
            let setting = setting.cast::<POWERBROADCAST_SETTING>();
            let source = unsafe { (&raw const (*setting).Data).cast::<u32>().read_unaligned() };
            listener(source != 0);
        }
        0
    }
}

#[cfg(not(windows))]
mod request {
    pub struct Request;

    impl Request {
        pub fn new() -> Result<Self, String> {
            Ok(Self)
        }
    }

    pub fn on_power_source(_tell: impl Fn(bool) + Send + Sync + 'static) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn power(enabled: bool, on_battery: bool) -> Power {
        Power {
            setting: Setting {
                enabled,
                on_battery,
                while_waiting: false,
            },
            ..Power::default()
        }
    }

    #[test]
    fn holds_only_while_something_works() {
        let awake = Awake(Mutex::new(power(true, false)));
        let held = || awake.0.lock().unwrap().held.is_some();
        awake.change(|_| {});
        assert!(!held());
        awake.change(|power| power.working = true);
        assert!(held());
        awake.change(|power| power.working = false);
        assert!(!held());
    }

    #[test]
    fn lets_go_when_turned_off_during_a_run() {
        let awake = Awake(Mutex::new(power(true, false)));
        awake.change(|power| power.working = true);
        awake.change(|power| power.setting.enabled = false);
        assert!(awake.0.lock().unwrap().held.is_none());
    }

    #[test]
    fn a_waiting_loop_counts_only_when_you_say_so() {
        let mut power = power(true, false);
        power.waiting = true;
        assert!(!power.wanted());
        power.setting.while_waiting = true;
        assert!(power.wanted());
    }

    #[test]
    fn on_battery_it_takes_the_second_setting() {
        for (enabled, on_battery, wanted) in [
            (true, true, true),
            (true, false, false),
            (false, true, false),
        ] {
            let mut power = power(enabled, on_battery);
            power.working = true;
            power.unplugged = true;
            assert_eq!(power.wanted(), wanted);
        }
    }

    #[test]
    fn follows_the_plug_during_a_run() {
        let awake = Awake(Mutex::new(power(true, false)));
        let held = || awake.0.lock().unwrap().held.is_some();
        awake.change(|power| power.working = true);
        awake.change(|power| power.unplugged = true);
        assert!(!held());
        awake.change(|power| power.unplugged = false);
        assert!(held());
    }

    #[cfg(windows)]
    #[test]
    fn hears_the_power_source_at_once() {
        let (sender, heard) = std::sync::mpsc::channel();
        request::on_power_source(move |unplugged| {
            let _ = sender.send(unplugged);
        })
        .unwrap();
        assert!(
            heard
                .recv_timeout(std::time::Duration::from_secs(5))
                .is_ok()
        );
    }
}
