use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

const POLL: Duration = Duration::from_millis(50);
/// How long output may still trickle in once the command itself has ended.
const LAST_OUTPUT: Duration = Duration::from_millis(500);

/// How a command came to its end.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "how")]
pub enum End {
    Exited { code: i32 },
    Stopped,
    TimedOut,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Pipe {
    Output,
    Errors,
}

/// What a command gets to read.
pub enum Input {
    Nothing,
    Text(String),
    /// Whatever is sent, for as long as the command runs.
    Lines(Receiver<String>),
}

/// The commands running now, by the id the interface gave them.
#[derive(Default)]
pub struct Commands(Mutex<HashMap<String, Arc<Stop>>>);

impl Commands {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Arc<Stop>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs the command so `stop_command` can end it by its id.
    pub fn run(
        &self,
        id: &str,
        command: Command,
        limit: Option<Duration>,
        output: impl Fn(String),
    ) -> Result<End, String> {
        self.run_with(id, command, limit, None, |_, line| output(line))
    }

    /// The same, with something for the command to read and its errors kept apart.
    pub fn run_with(
        &self,
        id: &str,
        command: Command,
        limit: Option<Duration>,
        input: Option<String>,
        output: impl Fn(Pipe, String),
    ) -> Result<End, String> {
        let input = input.map_or(Input::Nothing, Input::Text);
        self.run_fed(id, command, limit, input, output)
    }

    pub fn run_fed(
        &self,
        id: &str,
        command: Command,
        limit: Option<Duration>,
        input: Input,
        output: impl Fn(Pipe, String),
    ) -> Result<End, String> {
        let stop = Arc::new(Stop::default());
        self.lock().insert(id.into(), stop.clone());
        let end = stream(command, limit, input, &stop, output);
        self.lock().remove(id);
        end
    }
}

#[tauri::command(async)]
pub fn stop_command(id: String, commands: State<'_, Commands>) {
    if let Some(stop) = commands.lock().get(&id) {
        stop.request();
    }
}

/// Ends every command straight away, as Tenhand is closing.
pub fn stop_all(app: &AppHandle) {
    for stop in app.state::<Commands>().lock().values() {
        stop.request();
        if let Some(tree) = &*stop.tree() {
            tree.end();
        }
    }
}

#[derive(Default)]
pub struct Stop {
    requested: AtomicBool,
    tree: Mutex<Option<Tree>>,
}

impl Stop {
    fn request(&self) {
        self.requested.store(true, Ordering::Relaxed);
    }

    fn requested(&self) -> bool {
        self.requested.load(Ordering::Relaxed)
    }

    fn tree(&self) -> MutexGuard<'_, Option<Tree>> {
        self.tree.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// A process with everything it starts, held in a Windows job so none of them outlives a stop.
#[cfg(windows)]
struct Tree(std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl Tree {
    fn around(child: &Child) -> windows::core::Result<Self> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows::Win32::{
            Foundation::HANDLE,
            System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW},
        };
        // SAFETY: the new job handle is owned by the tree from here on, and the child's is valid while borrowed.
        unsafe {
            let job = CreateJobObjectW(None, None)?;
            let tree = Self(OwnedHandle::from_raw_handle(job.0));
            AssignProcessToJobObject(job, HANDLE(child.as_raw_handle()))?;
            Ok(tree)
        }
    }

    fn end(&self) {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::TerminateJobObject};
        // SAFETY: the job handle is open for as long as the tree is.
        if let Err(error) = unsafe { TerminateJobObject(HANDLE(self.0.as_raw_handle()), 1) } {
            eprintln!("[stoppable] could not end a command's processes: {error}");
        }
    }
}

#[cfg(not(windows))]
struct Tree;

#[cfg(not(windows))]
impl Tree {
    fn around(_: &Child) -> std::io::Result<Self> {
        Ok(Self)
    }

    fn end(&self) {}
}

/// Runs the command, sending each line of its output and errors as it comes, until it ends,
/// is stopped or reaches its limit.
fn stream(
    mut command: Command,
    limit: Option<Duration>,
    input: Input,
    stop: &Stop,
    output: impl Fn(Pipe, String),
) -> Result<End, String> {
    command
        .stdin(match input {
            Input::Nothing => Stdio::null(),
            _ => Stdio::piped(),
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let started = Instant::now();
    match Tree::around(&child) {
        Ok(tree) => *stop.tree() = Some(tree),
        Err(error) => {
            let _ = child.kill();
            return Err(format!("it couldn't be made stoppable: {error}"));
        }
    }
    if let Some(mut stdin) = child.stdin.take() {
        // A command that doesn't read it would block this.
        thread::spawn(move || match input {
            Input::Nothing => {}
            Input::Text(text) => drop(stdin.write_all(text.as_bytes())),
            Input::Lines(lines) => {
                for line in lines {
                    if stdin.write_all(line.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
    }
    let (sender, lines) = channel();
    forward(Pipe::Output, child.stdout.take().unwrap(), sender.clone());
    forward(Pipe::Errors, child.stderr.take().unwrap(), sender);

    let end = loop {
        match lines.recv_timeout(POLL) {
            Ok((pipe, line)) => output(pipe, line),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => thread::sleep(POLL),
        }
        if stop.requested() {
            break End::Stopped;
        }
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            break End::Exited {
                code: status.code().unwrap_or(-1),
            };
        }
        if limit.is_some_and(|limit| started.elapsed() >= limit) {
            break End::TimedOut;
        }
    };
    if !matches!(end, End::Exited { .. }) {
        if let Some(tree) = &*stop.tree() {
            tree.end();
        }
        let _ = child.kill();
        child.wait().map_err(|error| error.to_string())?;
    }
    drain(&lines, output);
    Ok(end)
}

/// Passes on what is left. A program the command left running can hold the output open for as
/// long as it likes, so this doesn't wait for the end of it.
fn drain(lines: &Receiver<(Pipe, String)>, output: impl Fn(Pipe, String)) {
    let until = Instant::now() + LAST_OUTPUT;
    while let Ok((pipe, line)) = lines.recv_timeout(until.saturating_duration_since(Instant::now()))
    {
        output(pipe, line);
    }
}

/// Reads to the end even when nobody listens anymore: a program left running would fail or
/// block on a closed or full pipe.
fn forward(pipe: Pipe, stream: impl Read + Send + 'static, lines: Sender<(Pipe, String)>) {
    thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut line = Vec::new();
        while reader
            .read_until(b'\n', &mut line)
            .is_ok_and(|read| read > 0)
        {
            let text = String::from_utf8_lossy(&line);
            let _ = lines.send((pipe, text.trim_end_matches(['\r', '\n']).into()));
            line.clear();
        }
    });
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::setup::powershell;

    const SOON: Duration = Duration::from_secs(20);

    fn script(text: &str) -> Command {
        let mut command = powershell(&std::env::temp_dir());
        command.args(["-Command", text]);
        command
    }

    /// Starts a child that holds the output open, prints its process id, then does `then`.
    fn with_child(then: &str) -> String {
        format!(
            "$child = Start-Process ping -ArgumentList '-n','60','127.0.0.1' -NoNewWindow -PassThru; \
             Write-Output \"child $($child.Id)\"; {then}"
        )
    }

    fn child_id(line: &str) -> Option<String> {
        line.strip_prefix("child ").map(Into::into)
    }

    fn is_running(id: &str) -> bool {
        let listed = Command::new("tasklist")
            .args(["/NH", "/FI", &format!("PID eq {id}")])
            .output()
            .unwrap();
        String::from_utf8_lossy(&listed.stdout).contains("PING.EXE")
    }

    #[test]
    fn a_command_that_ends_in_time_reports_its_exit_code_and_all_its_output() {
        let lines = Mutex::new(Vec::new());
        let end = Commands::default()
            .run(
                "a",
                script(
                    "1..200 | ForEach-Object { $_ }; [Console]::Error.WriteLine('oops'); exit 3",
                ),
                Some(SOON),
                |line| lines.lock().unwrap().push(line),
            )
            .unwrap();
        assert_eq!(end, End::Exited { code: 3 });
        let lines = lines.into_inner().unwrap();
        assert_eq!(lines.len(), 201);
        assert!(lines.contains(&"200".into()) && lines.contains(&"oops".into()));
    }

    #[test]
    fn a_command_can_be_answered_while_it_runs() {
        let (answer, answers) = channel();
        let said = Mutex::new(Vec::new());
        let end = Commands::default().run_fed(
            "a",
            script("'name?'; $name = [Console]::In.ReadLine(); \"hi $name\""),
            Some(SOON),
            Input::Lines(answers),
            |_, line| {
                if line == "name?" {
                    answer.send("sam\n".into()).unwrap();
                }
                said.lock().unwrap().push(line);
            },
        );
        assert_eq!(end, Ok(End::Exited { code: 0 }));
        assert_eq!(said.into_inner().unwrap(), ["name?", "hi sam"]);
    }

    #[test]
    fn the_limit_ends_the_command_and_the_children_it_started() {
        let child = Mutex::new(None);
        let started = Instant::now();
        let end = Commands::default()
            .run(
                "a",
                script(&with_child("Start-Sleep 60")),
                Some(Duration::from_secs(5)),
                |line| {
                    if let Some(id) = child_id(&line) {
                        *child.lock().unwrap() = Some(id);
                    }
                },
            )
            .unwrap();
        assert_eq!(end, End::TimedOut);
        assert!(started.elapsed() < SOON);
        let child = child.into_inner().unwrap().expect("the child started");
        assert!(!is_running(&child));
    }

    #[test]
    fn stop_ends_only_the_command_it_names_with_its_children() {
        let commands = Commands::default();
        let child = Mutex::new(None);
        let started = Instant::now();
        let (stopped, other) = thread::scope(|scope| {
            let other =
                scope.spawn(|| commands.run("other", script("Start-Sleep 3"), None, |_| {}));
            let stopped = commands.run("a", script(&with_child("Start-Sleep 60")), None, |line| {
                if let Some(id) = child_id(&line) {
                    assert!(is_running(&id));
                    *child.lock().unwrap() = Some(id);
                    commands.lock()["a"].request();
                }
            });
            (stopped.unwrap(), other.join().unwrap().unwrap())
        });
        assert_eq!(stopped, End::Stopped);
        assert_eq!(other, End::Exited { code: 0 });
        assert!(started.elapsed() < SOON);
        let child = child.into_inner().unwrap().expect("the child started");
        assert!(!is_running(&child));
        assert!(commands.lock().is_empty());
    }

    #[test]
    fn a_child_left_running_doesnt_hold_up_a_command_that_finished() {
        let child = Mutex::new(None);
        let started = Instant::now();
        let end = Commands::default()
            .run("a", script(&with_child("exit 0")), None, |line| {
                if let Some(id) = child_id(&line) {
                    *child.lock().unwrap() = Some(id);
                }
            })
            .unwrap();
        assert_eq!(end, End::Exited { code: 0 });
        assert!(started.elapsed() < SOON);
        let child = child.into_inner().unwrap().expect("the child started");
        assert!(is_running(&child));
        Command::new("taskkill")
            .args(["/F", "/PID", &child])
            .output()
            .unwrap();
    }
}
