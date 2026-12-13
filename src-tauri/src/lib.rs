use tauri::{Emitter, Manager};

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    stage: String,
    percent: Option<u8>,
    downloaded: u64,
    total: Option<u64>,
}

#[tauri::command]
fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn is_flatpak_env() -> bool {
    cfg!(target_os = "linux") && std::path::Path::new("/.flatpak-info").exists()
}

#[tauri::command]
async fn install_flatpak_update(
    app: tauri::AppHandle,
    url: String,
    expected_size: Option<u64>,
) -> Result<(), String> {
    if !url.starts_with("https://github.com/learnnishkaam/learn-duckdb/") {
        return Err("Update URL must originate from the official learnnishkaam/learn-duckdb repository.".into());
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, expected_size);
        return Err("In-app Flatpak updates are only supported on Linux Flatpak builds.".into());
    }

    #[cfg(target_os = "linux")]
    {
        if !std::path::Path::new("/.flatpak-info").exists() {
            return Err("In-app Flatpak updates are only available inside the Flatpak package.".into());
        }

        let app_for_task = app.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            use std::sync::{
                atomic::{AtomicBool, Ordering},
                Arc,
            };

            let cache_dir = app_for_task
                .path()
                .app_cache_dir()
                .map_err(|e| format!("Failed to locate app cache directory: {e}"))?;
            std::fs::create_dir_all(&cache_dir)
                .map_err(|e| format!("Failed to create update cache directory: {e}"))?;

            let bundle_path = cache_dir.join("learn-duckdb-update.flatpak");
            let _ = std::fs::remove_file(&bundle_path);

            let _ = app_for_task.emit(
                "update-progress",
                UpdateProgress {
                    stage: "downloading".into(),
                    percent: Some(0),
                    downloaded: 0,
                    total: expected_size,
                },
            );

            let child = std::process::Command::new("curl")
                .args([
                    "-fsSL",
                    "--retry",
                    "2",
                    "--connect-timeout",
                    "20",
                    "-o",
                ])
                .arg(&bundle_path)
                .arg(&url)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .map_err(|e| format!("Failed to start download (curl): {e}"))?;

            let done = Arc::new(AtomicBool::new(false));
            let watcher_done = Arc::clone(&done);
            let watcher_path = bundle_path.clone();
            let watcher_app = app_for_task.clone();

            let watcher = std::thread::spawn(move || {
                let mut last_bytes: u64 = 0;
                while !watcher_done.load(Ordering::Relaxed) {
                    if let Ok(meta) = std::fs::metadata(&watcher_path) {
                        let downloaded = meta.len();
                        if downloaded != last_bytes {
                            last_bytes = downloaded;
                            let percent = expected_size
                                .filter(|&t| t > 0)
                                .map(|t| ((downloaded.saturating_mul(100) / t).min(99)) as u8);
                            let _ = watcher_app.emit(
                                "update-progress",
                                UpdateProgress {
                                    stage: "downloading".into(),
                                    percent,
                                    downloaded,
                                    total: expected_size,
                                },
                            );
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(120));
                }
            });

            let output = child
                .wait_with_output()
                .map_err(|e| format!("Download process interrupted: {e}"))?;
            done.store(true, Ordering::Relaxed);
            let _ = watcher.join();

            if !output.status.success() {
                let _ = std::fs::remove_file(&bundle_path);
                let err_msg = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(if err_msg.is_empty() {
                    "Failed to download Flatpak update bundle.".into()
                } else {
                    format!("Failed to download update: {err_msg}")
                });
            }

            let final_size = std::fs::metadata(&bundle_path)
                .map(|m| m.len())
                .unwrap_or(0);
            if final_size == 0 {
                let _ = std::fs::remove_file(&bundle_path);
                return Err("Downloaded Flatpak bundle was empty.".into());
            }

            let _ = app_for_task.emit(
                "update-progress",
                UpdateProgress {
                    stage: "installing".into(),
                    percent: Some(100),
                    downloaded: final_size,
                    total: expected_size.or(Some(final_size)),
                },
            );

            let install_script = r#"
if flatpak info --system io.github.learnnishkaam.LearnDuckDB >/dev/null 2>&1; then
  if command -v pkexec >/dev/null 2>&1; then
    pkexec flatpak install --system -y --noninteractive --bundle --reinstall "$1"
  else
    flatpak install --system -y --noninteractive --bundle --reinstall "$1"
  fi
else
  flatpak install --user -y --noninteractive --bundle --reinstall "$1"
fi
"#;

            let install_out = std::process::Command::new("flatpak-spawn")
                .args(["--host", "sh", "-c", install_script, "--"])
                .arg(&bundle_path)
                .stdin(std::process::Stdio::null())
                .output()
                .map_err(|e| format!("Failed to invoke host Flatpak installer: {e}"))?;

            let _ = std::fs::remove_file(&bundle_path);

            if !install_out.status.success() {
                if install_out.status.code() == Some(126) {
                    return Err("Flatpak update installation was cancelled.".into());
                }
                let stderr = String::from_utf8_lossy(&install_out.stderr).trim().to_string();
                return Err(if stderr.is_empty() {
                    "Flatpak update installation failed.".into()
                } else {
                    format!("Flatpak install failed: {stderr}")
                });
            }

            let _ = app_for_task.emit(
                "update-progress",
                UpdateProgress {
                    stage: "restarting".into(),
                    percent: Some(100),
                    downloaded: final_size,
                    total: expected_size.or(Some(final_size)),
                },
            );

            let _ = std::process::Command::new("flatpak-spawn")
                .args([
                    "--host",
                    "sh",
                    "-c",
                    "sleep 0.4; nohup flatpak run io.github.learnnishkaam.LearnDuckDB >/dev/null 2>&1 &",
                ])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn();

            app_for_task.exit(0);
            Ok(())
        })
        .await
        .map_err(|e| format!("Update task failed: {e}"))?
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only http and https URLs are supported".into());
    }

    #[cfg(target_os = "linux")]
    {
        let mut cmd = if std::path::Path::new("/.flatpak-info").exists() {
            let mut c = std::process::Command::new("flatpak-spawn");
            c.args(["--host", "xdg-open", &url]);
            c
        } else {
            let mut c = std::process::Command::new("xdg-open");
            c.arg(&url);
            c
        };

        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;

        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;

        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;

        return Ok(());
    }
}

#[tauri::command]
fn play_ui_sound(effect: String, volume: Option<f32>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let vol = volume.unwrap_or(1.0).clamp(0.0, 1.0);
        if vol <= 0.0 {
            return Ok(());
        }

        let bytes: &[u8] = match effect.as_str() {
            "click" => include_bytes!("../../public/sounds/click.ogg"),
            "tick" => include_bytes!("../../public/sounds/tick.ogg"),
            "pop" => include_bytes!("../../public/sounds/pop.ogg"),
            "success" => include_bytes!("../../public/sounds/success.ogg"),
            "error" => include_bytes!("../../public/sounds/error.ogg"),
            _ => return Err(format!("Unknown sound effect: {effect}")),
        };

        let dir = std::env::temp_dir().join("learn-duckdb-ui-sounds");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file_path = dir.join(format!("{effect}.ogg"));

        if !file_path.exists() {
            std::fs::write(&file_path, bytes).map_err(|e| e.to_string())?;
        }

        let path_str = file_path.to_string_lossy().to_string();
        let pw_vol = format!("{vol:.2}");
        let pa_vol = format!("--volume={}", (vol * 65536.0).round() as u32);
        let ff_vol = format!("{}", (vol * 100.0).round() as u32);

        let has_pipewire_socket = std::env::var_os("XDG_RUNTIME_DIR")
            .map(|d| std::path::PathBuf::from(d).join("pipewire-0").exists())
            .unwrap_or(false);

        let mut players: Vec<(&str, Vec<&str>)> = vec![
            ("paplay", vec![pa_vol.as_str(), path_str.as_str()]),
        ];
        if has_pipewire_socket {
            players.push(("pw-play", vec!["--volume", pw_vol.as_str(), path_str.as_str()]));
        }
        players.push(("ogg123", vec!["-q", path_str.as_str()]));
        players.push((
            "ffplay",
            vec![
                "-volume",
                ff_vol.as_str(),
                "-nodisp",
                "-autoexit",
                "-loglevel",
                "quiet",
                path_str.as_str(),
            ],
        ));

        for (bin, args) in players {
            if let Ok(mut child) = std::process::Command::new(bin)
                .args(&args)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
            {
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok(());
            }
        }

        return Err("No Linux CLI audio player available".into());
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (effect, volume);
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            open_external_url,
            play_ui_sound,
            get_app_version,
            is_flatpak_env,
            install_flatpak_update
        ])
        .setup(|app| {
            #[cfg(target_os = "linux")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_decorations(false);
                    use gtk::prelude::*;
                    use std::cell::Cell;
                    use std::rc::Rc;

                    if let Ok(gtk_window) = window.gtk_window() {
                        gtk_window.add_events(gdk::EventMask::TOUCHPAD_GESTURE_MASK);

                        let gesture = gtk::GestureZoom::new(&gtk_window);
                        gesture.set_propagation_phase(gtk::PropagationPhase::Capture);

                        let last_scale = Rc::new(Cell::new(1.0_f64));

                        let begin_scale = Rc::clone(&last_scale);
                        gesture.connect_begin(move |g, _| {
                            begin_scale.set(1.0);
                            g.set_state(gtk::EventSequenceState::Claimed);
                        });

                        gesture.connect_update(|g, _| {
                            g.set_state(gtk::EventSequenceState::Claimed);
                        });

                        let change_scale = Rc::clone(&last_scale);
                        let app_pinch = app.handle().clone();
                        gesture.connect_scale_changed(move |g, scale| {
                            g.set_state(gtk::EventSequenceState::Claimed);
                            let prev = change_scale.get();
                            if prev > 0.0 && scale > 0.0 {
                                let factor = scale / prev;
                                if (factor - 1.0).abs() > 0.002 {
                                    change_scale.set(scale);
                                    let _ = app_pinch.emit("native-zoom", factor.clamp(0.75, 1.35));
                                }
                            }
                        });

                        let end_scale = Rc::clone(&last_scale);
                        gesture.connect_end(move |_, _| {
                            end_scale.set(1.0);
                        });

                        let cancel_scale = Rc::clone(&last_scale);
                        gesture.connect_cancel(move |_, _| {
                            cancel_scale.set(1.0);
                        });

                        unsafe {
                            gtk_window.set_data("learnduckdb-zoom-guard", gesture);
                        }
                    }

                    let app_scroll = app.handle().clone();
                    let _ = window.with_webview(move |webview| {
                        use webkit2gtk::WebViewExt;
                        let view = webview.inner();
                        view.add_events(gdk::EventMask::TOUCHPAD_GESTURE_MASK);
                        view.set_zoom_level(1.0);
                        view.connect_zoom_level_notify(|v| {
                            if (v.zoom_level() - 1.0).abs() > f64::EPSILON {
                                v.set_zoom_level(1.0);
                            }
                        });
                        view.connect_event(move |_, event| match event.event_type() {
                            gdk::EventType::TouchpadPinch => glib::Propagation::Stop,
                            gdk::EventType::Scroll => {
                                if let Some(scroll) = event.downcast_ref::<gdk::EventScroll>() {
                                    if scroll.state().contains(gdk::ModifierType::CONTROL_MASK) {
                                        let factor = match scroll.direction() {
                                            gdk::ScrollDirection::Up => Some(1.12),
                                            gdk::ScrollDirection::Down => Some(0.89),
                                            gdk::ScrollDirection::Smooth => {
                                                let (_, dy) = scroll.delta();
                                                if dy.abs() > f64::EPSILON {
                                                    Some((-dy * 0.14).exp().clamp(0.8, 1.25))
                                                } else {
                                                    None
                                                }
                                            }
                                            _ => None,
                                        };
                                        if let Some(f) = factor {
                                            let _ = app_scroll.emit("native-zoom", f);
                                        }
                                        return glib::Propagation::Stop;
                                    }
                                }
                                glib::Propagation::Proceed
                            }
                            _ => glib::Propagation::Proceed,
                        });
                    });
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Learn DuckDB desktop application");
}
