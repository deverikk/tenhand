use std::collections::HashSet;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream};
use std::ops::RangeInclusive;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::State;

use crate::db::Database;
use crate::sessions;

pub const RANGE: RangeInclusive<u16> = 5174..=5199;

#[derive(Default)]
pub struct Reserved(Mutex<HashSet<u16>>);

impl Reserved {
    pub fn release(&self, port: u16) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&port);
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Allocated {
    pub port: u16,
    pub busy: Vec<u16>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortRange {
    pub first: u16,
    pub last: u16,
    pub in_use: usize,
}

#[tauri::command(async)]
pub fn allocate_port(
    database: State<'_, Database>,
    reserved: State<'_, Reserved>,
) -> Result<Allocated, String> {
    let mut reserved = reserved.0.lock().unwrap_or_else(|e| e.into_inner());
    let assigned = assigned(&database)?;
    let allocated = pick(
        |port| assigned.contains(&port) || reserved.contains(&port),
        is_free,
    )
    .ok_or_else(|| {
        format!(
            "Every port from {} to {} is taken.",
            RANGE.start(),
            RANGE.end()
        )
    })?;
    reserved.insert(allocated.port);
    Ok(allocated)
}

#[tauri::command(async)]
pub fn port_range(database: State<'_, Database>) -> Result<PortRange, String> {
    Ok(PortRange {
        first: *RANGE.start(),
        last: *RANGE.end(),
        in_use: assigned(&database)?.len(),
    })
}

fn assigned(database: &Database) -> Result<HashSet<u16>, String> {
    let ports = sessions::worktree_ports(&database.lock()).map_err(|error| error.to_string())?;
    Ok(ports
        .into_iter()
        .filter(|(_, worktree)| Path::new(worktree).is_dir())
        .map(|(port, _)| port)
        .collect())
}

fn pick(taken: impl Fn(u16) -> bool, free: impl Fn(u16) -> bool) -> Option<Allocated> {
    let mut busy = Vec::new();
    for port in RANGE.filter(|&port| !taken(port)) {
        if free(port) {
            return Some(Allocated { port, busy });
        }
        busy.push(port);
    }
    None
}

/// Whether something answers there, such as a dev server.
/// A port nobody uses now, for one run of a command. It isn't kept for anyone.
#[tauri::command(async)]
pub fn free_port(database: State<'_, Database>) -> Result<u16, String> {
    let assigned = assigned(&database)?;
    pick(|port| assigned.contains(&port), is_free)
        .map(|allocated| allocated.port)
        .ok_or_else(|| "No free port is left.".into())
}

#[tauri::command(async)]
pub fn port_in_use(port: u16) -> bool {
    !is_free(port)
}

fn is_free(port: u16) -> bool {
    let answers =
        |addr: SocketAddr| TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok();
    let v4 = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let v6 = SocketAddr::from((Ipv6Addr::LOCALHOST, port));
    !answers(v4) && !answers(v6) && TcpListener::bind(v4).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_assigned_ports_and_reports_busy_ones() {
        let picked = pick(|port| port == 5174, |port| port != 5175).unwrap();
        assert_eq!(
            picked,
            Allocated {
                port: 5176,
                busy: vec![5175]
            }
        );
        assert_eq!(pick(|_| false, |_| true).unwrap().port, 5174);
        assert_eq!(pick(|_| true, |_| true), None);
    }

    #[test]
    fn sees_a_port_something_listens_on() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(!is_free(port));
        drop(listener);
        assert!(is_free(port));
    }
}
