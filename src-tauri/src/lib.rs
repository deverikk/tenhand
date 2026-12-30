// First, so every other module can use its macros.
#[macro_use]
mod logging;

mod account_folder;
mod account_sign_in;
mod accounts;
mod agents;
mod approvals;
mod archive;
mod artifact_copies;
mod artifact_versions;
mod artifacts;
mod attachments;
mod autostart;
mod awake;
mod cards;
mod checkpoints;
mod claude_review;
mod claude_settings;
mod clock;
mod closing;
mod comments;
mod commit;
mod commit_parts;
mod config_files;
mod config_watch;
mod connector_login;
mod connectors;
mod context;
mod db;
mod diagnostics;
mod discard;
mod drafts;
mod editors;
mod extension_files;
mod extension_manifest;
mod extension_net;
mod extension_pages;
mod extension_starter;
mod extension_theme;
mod extensions;
mod file_links;
mod files;
mod folders;
mod gate;
mod git;
mod github;
mod github_accounts;
mod github_api;
mod github_auth;
mod github_autofix;
mod github_checks;
mod github_issues;
mod github_merge;
mod github_pages;
mod github_pull_detail;
mod github_pull_edit;
mod github_pulls;
mod github_suggestions;
mod github_threads;
mod groups;
mod handoff;
mod hook_test;
mod hooks;
mod import_kinds;
mod instructions;
mod launch_file;
mod linked;
mod loop_check;
mod loops;
mod mentions;
mod merge;
mod merge_editor;
mod notifications;
mod notify;
mod output_styles;
mod own_windows;
mod page_menu;
mod page_problems;
mod page_title;
mod permissions;
mod pictures;
mod plugins;
mod ports;
mod preview;
mod preview_sites;
mod project_hooks;
mod project_settings;
mod projects;
mod pull_conflicts;
mod pull_open;
mod pull_review;
mod queue;
mod readiness;
mod review;
mod run_commands;
mod search;
mod session_options;
mod session_pulls;
mod sessions;
mod setup;
mod shells;
mod sidecar;
mod skill_files;
mod skill_import;
mod skill_sources;
mod skills;
mod spending;
mod start_folder;
mod start_over;
mod stoppable;
mod sync;
mod task_templates;
mod taskbar;
mod terminal;
mod tray;
mod trials;
mod typed;
mod updates;
mod wakeups;
mod window_place;
mod worktree;

use std::sync::Mutex;

use tauri::{AppHandle, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    readiness::extend_path();
    tauri::Builder::default()
        // First, so a second copy ends before it touches the database.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !autostart::asks_for_tray(args.into_iter()) {
                notify::show_window(app);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol(artifacts::SCHEME, artifacts::protocol)
        .register_asynchronous_uri_scheme_protocol(
            extension_pages::SCHEME,
            extension_pages::protocol,
        )
        .manage(extensions::Looking::default())
        .manage(extensions::Watching::default())
        .manage(skill_import::Import::default())
        .manage(skill_sources::Updates::default())
        .manage(sidecar::Sidecar::default())
        .manage(claude_review::Reviews::default())
        .manage(tray::Tray::default())
        .manage(awake::Awake::default())
        .manage(autostart::Waiting::default())
        .manage(closing::Closing::default())
        .manage(window_place::Remembered::default())
        .manage(notify::Asking::default())
        .manage(approvals::Pending::default())
        .manage(preview::Watchers::default())
        .manage(ports::Reserved::default())
        .manage(terminal::Terminals::default())
        .manage(stoppable::Commands::default())
        .manage(connector_login::Logins::default())
        .manage(account_sign_in::SignIns::default())
        .manage(config_watch::Watching::default())
        .manage(files::Searches::default())
        .manage(files::Watching::default())
        .manage(github_auth::DeviceFlow::default())
        .manage(updates::Updates::default())
        // A plain #[tauri::command] runs on the UI thread, so commands that wait on the
        // database lock or the disk are marked async.
        .invoke_handler(tauri::generate_handler![
            clock::clock_24h,
            page_menu::watch_page_menu,
            page_menu::edit_page,
            extensions::list_extensions,
            extensions::look_in_extension,
            extensions::look_in_extension_folder,
            extensions::look_for_extension_update,
            extensions::add_extension,
            extensions::load_extension_folder,
            extensions::remove_extension,
            extensions::turn_extension,
            extensions::allow_extension,
            extensions::extension_data,
            extensions::save_extension_data,
            extensions::watch_extension,
            extensions::unwatch_extension,
            extension_starter::make_extension,
            extension_pages::stage_extension,
            extension_net::extension_fetch,
            extension_net::extension_keys,
            extension_net::save_extension_key,
            extension_files::list_extension_files,
            extension_files::read_extension_file,
            autostart::show_drawn,
            autostart::starts_with_windows,
            autostart::set_start_with_windows,
            folders::folders_exist,
            git::git_status,
            github::github_link,
            github::github_repo,
            github_auth::github_status,
            github_auth::github_device_start,
            github_auth::github_device_wait,
            github_auth::github_device_cancel,
            github_accounts::github_accounts,
            github_accounts::github_repo_account,
            github_accounts::github_who_can,
            github_accounts::github_use_account,
            github_accounts::github_sign_out,
            github_pulls::github_pull_requests,
            github_pulls::github_more_pulls,
            github_pulls::github_search_pulls,
            github_pulls::github_pulls_changed,
            github_pull_detail::github_pull_detail,
            github_pull_detail::github_file_versions,
            github_pull_edit::github_pull_people,
            github_pull_edit::github_reviewer_choices,
            github_pull_edit::github_change_reviewers,
            github_pull_edit::github_save_pull,
            github_pull_edit::github_set_draft,
            github_pull_edit::github_close_pull,
            github_pull_edit::github_change_base,
            github_pull_edit::github_branch_names,
            github_pull_edit::redraft_pull_description,
            github_autofix::github_writers,
            github_autofix::github_branch_failures,
            github_autofix::fix_place,
            github_autofix::fix_outcome,
            github_autofix::fix_push,
            github_autofix::session_cost,
            github_checks::github_pull_checks,
            github_checks::github_job,
            github_checks::github_job_log,
            github_checks::github_rerun_failed,
            github_merge::github_merge_state,
            github_merge::github_merge,
            github_merge::github_delete_branch,
            github_merge::github_auto_merge,
            github_merge::github_update_branch,
            github_suggestions::apply_suggestions,
            github_suggestions::undo_suggestions,
            github_suggestions::push_suggestions,
            github_threads::github_review_threads,
            github_threads::github_reply_thread,
            github_threads::github_resolve_thread,
            github_threads::github_submit_review,
            github_issues::github_issues,
            github_issues::github_more_issues,
            github_issues::github_search_issues,
            github_issues::github_issue,
            github_issues::github_comment_on_issue,
            github_issues::github_set_issue_state,
            pull_conflicts::pull_conflicts,
            pull_conflicts::merge_resolution,
            pull_conflicts::resolution_versions,
            pull_conflicts::push_branch,
            merge_editor::start_merge,
            merge_editor::merge_files,
            merge_editor::conflict_sides,
            merge_editor::save_resolution,
            merge_editor::take_side,
            merge_editor::reset_conflict,
            merge_editor::commit_merge,
            merge_editor::abort_merge,
            worktree::pull_updated_branch,
            worktree::clean_merged_branch,
            awake::set_keep_awake,
            awake::set_loop_waiting,
            wakeups::list_wakeups,
            wakeups::save_wakeups,
            closing::closing_received,
            closing::keep_in_tray,
            closing::show_window,
            own_windows::open_own_window,
            own_windows::focus_own_window,
            own_windows::close_own_window,
            closing::quit,
            logging::log_interface_error,
            notify::show_toast,
            notify::remove_toast,
            notify::play_sound,
            notifications::list_notifications,
            notifications::add_notification,
            notifications::read_notifications,
            projects::remove_project,
            editors::list_editors,
            editors::program_exists,
            editors::open_in_editor,
            editors::sample_file,
            file_links::resolve_files,
            file_links::view_file,
            file_links::read_picture,
            pictures::save_picture,
            pictures::save_text,
            pictures::export_session,
            file_links::renamed_file,
            file_links::open_folder,
            files::list_session_files,
            files::list_session_folder,
            files::search_session_files,
            files::stop_file_search,
            files::watch_session_files,
            files::unwatch_session_files,
            review::changed_files,
            review::changed_repositories,
            cards::list_cards,
            cards::create_card,
            cards::card_from_session,
            cards::update_card,
            cards::move_card,
            cards::start_card,
            cards::ready_cards,
            cards::queued_cards,
            cards::queue_card,
            cards::unqueue_card,
            cards::card_waits,
            cards::fail_card_start,
            cards::card_seen,
            cards::follow_session_card,
            cards::card_cost,
            cards::refresh_card_files,
            cards::keep_card_plan,
            cards::save_card_notes,
            cards::reset_card,
            start_over::branch_copy_name,
            start_over::throw_away_worktree,
            cards::delete_card,
            cards::restore_card,
            comments::list_review_comments,
            comments::add_review_comment,
            comments::edit_review_comment,
            comments::delete_review_comment,
            comments::send_review_comments,
            comments::settle_review_comments,
            pull_review::start_pull_review,
            pull_review::decide_pull_finding,
            claude_review::start_claude_review,
            claude_review::stop_claude_review,
            claude_review::read_claude_review,
            claude_review::accept_finding,
            claude_review::dismiss_finding,
            claude_review::reopen_finding,
            claude_review::put_claude_review_away,
            commit::uncommitted_files,
            commit::draft_commit_message,
            handoff::draft_handoff,
            handoff::stop_handoff,
            commit::commit_changes,
            commit_parts::uncommitted_parts,
            commit::last_commit,
            commit::undo_commit,
            sync::sync_look,
            sync::sync_pull,
            sync::sync_push,
            sync::sync_state,
            sync::sync_undo,
            sync::sync_update,
            discard::discard_files,
            discard::discard_lines,
            discard::undo_discard,
            discard::uncommitted_lines,
            merge::check_merge,
            merge::merge_worktree,
            merge::undo_merge,
            checkpoints::list_checkpoints,
            checkpoints::checkpoint_changes,
            checkpoints::compare_checkpoints,
            checkpoints::checkpoint_versions,
            checkpoints::rewind_code,
            sidecar::rewind_conversation,
            review::file_versions,
            review::read_compared_picture,
            sessions::list_sessions,
            sessions::take_crashed_sessions,
            sessions::mark_session_unread,
            archive::archivable_sessions,
            archive::archive_sessions,
            archive::unarchive_sessions,
            groups::set_session_group,
            search::search_sessions,
            mentions::mention_files,
            mentions::session_excerpt,
            sidecar::start_session,
            sidecar::save_worktree_session,
            sidecar::open_session,
            sidecar::load_history,
            sidecar::rename_session,
            sidecar::pin_session,
            sidecar::delete_session,
            sidecar::stop_session,
            queue::list_queues,
            drafts::list_drafts,
            drafts::save_draft,
            queue::save_queue,
            queue::queue_messages,
            attachments::add_attachment,
            attachments::save_attachment,
            attachments::save_attachment_as,
            attachments::remove_attachment,
            attachments::copy_attachment,
            page_title::page_title,
            task_templates::list_task_templates,
            task_templates::save_task_template,
            task_templates::remove_task_template,
            attachments::read_pasted_text,
            attachments::attachment_exists,
            attachments::clipboard_files,
            sidecar::set_permission_mode,
            sidecar::stop_task,
            sidecar::read_task_output,
            sidecar::set_model,
            sidecar::set_effort,
            project_settings::commit_email,
            project_settings::project_defaults,
            project_settings::save_project_defaults,
            project_settings::project_variables,
            project_settings::project_variable,
            project_settings::save_project_variables,
            project_settings::remove_project_variable,
            session_options::save_session_options,
            session_options::usual_cost,
            spending::read_spending,
            loop_check::check_loop,
            loops::loops,
            loops::save_loop,
            loops::remove_loop,
            loops::allow_loop,
            loops::set_loop_on,
            loops::save_loop_state,
            loops::save_loop_notes,
            loops::renew_loop_need,
            loops::start_loop_pass,
            loops::finish_loop_pass,
            loops::note_idle_check,
            loops::loop_passes,
            loops::open_loop_passes,
            loops::add_loop_changes,
            loops::loop_changes,
            loops::loop_projects,
            session_pulls::session_pulls,
            session_pulls::link_session_pull,
            session_pulls::refresh_session_pulls,
            context::session_context,
            context::instruction_facts,
            instructions::list_instructions,
            instructions::config_home,
            instructions::check_imports,
            config_files::save_config_file,
            config_files::recycle_config,
            skills::list_skills,
            skills::save_skill,
            skills::set_skill_listing,
            skills::draft_skill,
            output_styles::list_output_styles,
            output_styles::create_output_style,
            agents::list_agents,
            agents::set_agent_off,
            connectors::list_connectors,
            connectors::use_connectors,
            connectors::edit_connector,
            connectors::set_tool_rule,
            connectors::ask_connectors,
            connector_login::sign_in_connector,
            connector_login::cancel_sign_in,
            hook_test::test_hook,
            hooks::list_hooks,
            project_hooks::project_hooks,
            run_commands::run_commands,
            run_commands::allow_run_commands,
            run_commands::save_run_command,
            run_commands::add_run_commands,
            run_commands::remove_run_command,
            run_commands::move_run_command,
            run_commands::suggest_run_commands,
            run_commands::run_packages,
            project_hooks::answer_project_hooks,
            project_hooks::ask_project_hooks_again,
            hooks::save_hook,
            hooks::set_hooks_off,
            config_watch::watch_config,
            config_watch::unwatch_config,
            plugins::list_plugins,
            plugins::look_in_plugin,
            plugins::change_plugins,
            permissions::list_permissions,
            permissions::change_permissions,
            skill_import::find_in_link,
            skill_import::find_dropped,
            skill_import::look_inside,
            skill_import::add_looked_at,
            skill_import::drop_looked_at,
            skill_sources::skill_source,
            skill_sources::check_skill,
            skill_sources::update_skill,
            skill_sources::skip_skill_update,
            trials::start_trial,
            trials::stop_trial,
            trials::close_trial,
            ports::port_in_use,
            ports::free_port,
            context::read_context,
            context::turn_connector,
            sidecar::list_models,
            sidecar::list_commands,
            sidecar::read_plan_usage,
            sidecar::respond_permission,
            approvals::approved_commands,
            typed::typed_messages,
            sidecar::respond_preview,
            sidecar::respond_terminal,
            sidecar::respond_command,
            sidecar::respond_sessions,
            linked::linked_sessions,
            linked::link_sessions,
            linked::update_link,
            linked::unlink_sessions,
            sidecar::restart_sidecar,
            sidecar::sidecar_status,
            worktree::list_branches,
            worktree::create_worktree,
            worktree::checkout_worktree,
            worktree::worktree_status,
            worktree::open_terminal,
            worktree::list_worktrees,
            worktree::count_worktrees,
            worktree::folder_size,
            worktree::remove_worktree,
            worktree::keep_worktree,
            setup::read_setup_script,
            setup::edit_setup_script,
            setup::copy_env_files,
            setup::run_setup,
            gate::read_checks,
            gate::edit_checks,
            gate::run_check,
            stoppable::stop_command,
            cards::save_card_checks,
            cards::card_for_session,
            cards::save_card_pull,
            pull_open::pull_plan,
            pull_open::pull_templates,
            pull_open::draft_pull_description,
            pull_open::open_pull_request,
            readiness::check_readiness,
            account_sign_in::claude_accounts,
            account_sign_in::check_claude_accounts,
            account_sign_in::use_claude_account,
            account_sign_in::sign_in_claude,
            account_sign_in::send_sign_in_code,
            account_sign_in::sign_out_claude,
            account_sign_in::remove_claude_account,
            account_sign_in::claude_session_accounts,
            account_sign_in::set_session_account,
            diagnostics::read_diagnostics,
            ports::allocate_port,
            ports::port_range,
            artifact_copies::open_artifact,
            artifact_copies::save_artifact,
            artifact_versions::artifact_versions,
            artifact_versions::bring_back_artifact,
            artifacts::list_artifacts,
            artifacts::read_artifact,
            artifacts::stage_artifacts,
            preview::open_preview,
            preview::place_preview,
            preview::close_preview,
            preview::focus_preview,
            preview::suspend_preview,
            preview::resume_preview,
            preview::snapshot_preview,
            preview::preview_cdp,
            preview::preview_action,
            preview::preview_emulate,
            preview::preview_look,
            preview::preview_address,
            preview::preview_requests,
            preview_sites::preview_sites,
            preview_sites::allow_preview_site,
            preview_sites::forget_preview_site,
            terminal::spawn_terminal,
            terminal::attach_terminal,
            terminal::terminal_output,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::kill_terminal,
            terminal::busy_terminals,
            shells::list_shells,
            updates::update_status,
            updates::check_for_updates,
            updates::install_update
        ])
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Focused(true) => sidecar::import_sessions(window.app_handle()),
            tauri::WindowEvent::Focused(false) => window_place::remember(window),
            tauri::WindowEvent::Destroyed if own_windows::is_own(window.label()) => {
                own_windows::closed(window);
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                window_place::remember(window);
                if own_windows::is_own(window.label()) {
                    return;
                }
                api.prevent_close();
                closing::request(window.app_handle(), "window");
            }
            _ => {}
        })
        .setup(|app| {
            logging::init(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                window_place::restore(&window);
            }
            db::init(app.handle())?;
            github_accounts::load(app.handle());
            accounts::tidy(app.handle());
            comments::unsend_all(&app.state::<db::Database>().lock())?;
            tray::create(app.handle())?;
            awake::watch_battery(app.handle());
            // Runs still open from a previous launch ended when Tenhand was killed.
            let crashed = sidecar::interrupt_runs(app.handle(), sessions::CutOff::Crash);
            app.manage(sessions::Crashed(Mutex::new(crashed)));
            attachments::sweep(app.handle());
            artifact_versions::sweep(app.handle());
            trials::sweep(app.handle());
            sidecar::start(app.handle());
            updates::keep_checking(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { .. } => own_windows::keep_for_next_start(),
            tauri::RunEvent::Exit => shut_down(app),
            _ => {}
        });
}

fn shut_down(app: &AppHandle) {
    sidecar::kill(app);
    awake::set_working(app, false);
    terminal::kill_all(app);
    stoppable::stop_all(app);
    logging::flush();
}
