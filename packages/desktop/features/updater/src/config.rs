//! Quati-specific `rune_update` configuration: dual-protocol `AnomalyFeed`
//! (`anoma.ly/release` and `opencode.ai/update`), trust policies, and host hooks.

use std::sync::Arc;
use std::time::Duration;

use rune_update::config::{
    DEFAULT_CHECK_INTERVAL, DEFAULT_INITIAL_DELAY, DEFAULT_MANIFEST_TIMEOUT,
    UpdaterConfig as RuneUpdaterConfig,
};
const DEFAULT_SERVICE_URL: &str = "https://quati.invalid/update";
/// Static `schema: 1` feed published on every push to `main` by `.github/workflows/dev.yml`.
const DEV_SERVICE_URL: &str = "https://raw.githubusercontent.com/claudiumio/quati/updates";
/// Ed25519 public key of the dev manifest signer (32-byte hex). Keep in sync with
/// `script/dev-manifest.ts`; the private seed lives in the `QUATI_DEV_SIGNING_KEY` repository secret.
const DEV_SIGNING_PUBLIC_KEY: &str = "7f1cc3a9d241727f1d4943607afc1fb28e24b328d15c216c784c113a367ac57e";
use rune_update::feed::{
    AnomalyFeed, AnomalyProtocol, CheckCtx, Feed, FeedOutcome, VersionPolicy, allowed_update_url,
    is_loopback_http,
};
use rune_update::hooks::{ExternalOpen, ProfileLease, UpdateHooks};
use rune_update::model::{BuildChannel, Checksum, UpdateError};
use rune_update::trust::{MacTeamPolicy, SignatureMode, TrustPolicy, WindowsPublisherPolicy};

#[cfg(target_os = "linux")]
use crate::config_os::{linux_package_name, linux_wm_class};

/// Channel bundle IDs eligible for macOS team updates (`packages/desktop/src/main/identity.ts`).
pub const TEAM_BUNDLE_ID: &str = match option_env!("QUATI_RUNE_BUILD_CHANNEL") {
    Some(ch) if matches!(ch.as_bytes(), b"stable") => "io.github.claudiumio.quati",
    Some(ch) if matches!(ch.as_bytes(), b"beta") => "io.github.claudiumio.quati-rune.beta",
    _ => "io.github.claudiumio.quati.dev",
};

const MAC_SIGNING_TEAM: &str = "5NZ4Q7NXJ4";
pub(crate) const LEGACY_ENV_PREFIX: &str = "QUATI_UPDATE";
const HELPER_PREFIX: &str = "quati-update-helper-";

pub(crate) const GUI_EXE_NAMES: &[&str] = &[
    "Quati",
    "Quati Dev",
    "quati-desktop",
    "quati-dev",
    "quati-dev-local",
    "quati-rune",
];

pub(crate) const EXCLUDED_SIBLING_BINARIES: &[&str] = &[
    "quati-cli",
    "quati-pty",
    "quati-browser-engine",
    "quati-office-engine",
];

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(crate) const PREWARM_DATA_FILES: &[&str] = &[
    "quati.sqlite",
    "quati.sqlite-wal",
    "quati.sqlite-shm",
    "quati.sqlite-boot",
    "quati.sqlite-handoff",
];

/// A trimmed non-empty environment variable value.
#[allow(clippy::disallowed_methods)]
pub(crate) fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

pub(crate) fn debug_feed() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        env("QUATI_RUNE_UPDATE_FEED").or_else(|| env("QUATI_RUNE_RELEASE_URL"))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        env("QUATI_RUNE_UPDATE_FEED")
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn debug_skip_gatekeeper() -> bool {
    cfg!(debug_assertions) && env("QUATI_RUNE_SKIP_GATEKEEPER").as_deref() == Some("1")
}

pub(crate) fn harness_opt_in() -> bool {
    let update_feed = env("QUATI_RUNE_UPDATE_FEED");
    let release_url = env("QUATI_RUNE_RELEASE_URL");
    let allow = env("QUATI_RUNE_ALLOW_HARNESS_UPDATES");
    rune_update::policy::opt_in_active(
        cfg!(debug_assertions),
        cfg!(any(target_os = "macos", target_os = "linux")),
        update_feed.as_deref(),
        release_url.as_deref(),
        allow.as_deref(),
    )
}

#[cfg(target_os = "macos")]
const NIX_MACOS_BUNDLE_ID_TAG: &[u8] = b"<string>io.github.claudiumio.quati.nix</string>";
#[cfg(target_os = "macos")]
const INFO_PLIST_MAX_BYTES: u64 = 16 * 1024;

/// True when `QUATI_DISABLE_AUTOUPDATE` is set to `1` or `true` (case-insensitive),
/// matching `packages/cli/src/services/updater.ts`.
pub(crate) fn env_autoupdate_disabled() -> bool {
    env("QUATI_DISABLE_AUTOUPDATE").is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

#[cfg(unix)]
fn path_in_nix_store(path: &std::path::Path) -> bool {
    path.to_string_lossy().contains("/nix/store/")
}

#[cfg(target_os = "macos")]
fn has_nix_macos_bundle_id(exe: &std::path::Path) -> bool {
    use std::io::Read as _;

    let Some(plist) = exe
        .parent()
        .and_then(std::path::Path::parent)
        .map(|contents| contents.join("Info.plist"))
    else {
        return false;
    };
    let Ok(file) = std::fs::File::open(plist) else {
        return false;
    };
    let mut buf = Vec::new();
    if file.take(INFO_PLIST_MAX_BYTES).read_to_end(&mut buf).is_err() {
        return false;
    }
    buf.windows(NIX_MACOS_BUNDLE_ID_TAG.len())
        .any(|window| window == NIX_MACOS_BUNDLE_ID_TAG)
}

/// True when the running executable belongs to a Nix install: under `/nix/store/` directly or
/// after resolving symlinks, or on macOS inside a copied `.app` bundle with the Nix bundle ID.
pub(crate) fn is_nix_install() -> bool {
    #[cfg(unix)]
    {
        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        if path_in_nix_store(&exe) {
            return true;
        }
        let canonical = std::fs::canonicalize(&exe).ok();
        if canonical.as_deref().is_some_and(path_in_nix_store) {
            return true;
        }
        #[cfg(target_os = "macos")]
        if has_nix_macos_bundle_id(&exe)
            || canonical
                .as_deref()
                .is_some_and(|path| path != exe.as_path() && has_nix_macos_bundle_id(path))
        {
            return true;
        }
        false
    }
    #[cfg(not(unix))]
    {
        false
    }
}

pub(crate) fn active_service_url() -> String {
    if let Some(feed) = debug_feed() {
        return feed;
    }
    if is_dev_build() {
        return option_env!("QUATI_RUNE_UPDATE_BASE")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| DEV_SERVICE_URL.to_owned());
    }
    DEFAULT_SERVICE_URL.to_owned()
}

fn is_unified_service(service_base: &str) -> bool {
    let Some((_, rest)) = service_base.split_once("://") else {
        return false;
    };
    let without_qf = rest.split(['?', '#']).next().unwrap_or_default();
    let (authority, path) = match without_qf.find('/') {
        Some(idx) => (&without_qf[..idx], &without_qf[idx..]),
        None => (without_qf, ""),
    };
    let host = authority
        .strip_prefix('[')
        .and_then(|s| s.split_once(']').map(|(h, _)| h))
        .unwrap_or_else(|| authority.split(':').next().unwrap_or_default());
    let is_quati_host = host.eq_ignore_ascii_case("opencode.ai")
        || (host.len() > ".opencode.ai".len()
            && host.as_bytes()[host.len() - ".opencode.ai".len()..]
                .eq_ignore_ascii_case(b".opencode.ai"));
    let trimmed_path = path.trim_end_matches('/');
    is_quati_host || trimmed_path.ends_with("/update") || trimmed_path.ends_with("/api")
}

fn effective_build_channel() -> &'static str {
    let ch = crate::build_channel();
    if ch == "local" {
        option_env!("QUATI_RUNE_BUILD_CHANNEL")
            .filter(|s| !s.is_empty())
            .unwrap_or(ch)
    } else {
        ch
    }
}

/// True for builds of the `dev` channel, the only channel with a Quati update feed so far.
pub(crate) fn is_dev_build() -> bool {
    effective_build_channel() == "dev"
}

fn dev_signing_public_key() -> Option<[u8; 32]> {
    match Checksum::from_hex_sha256(DEV_SIGNING_PUBLIC_KEY).ok()? {
        Checksum::Sha256(key) => Some(key),
        Checksum::Sha512(_) => None,
    }
}

pub(crate) fn feed_channel_for(service_base: &str, build_channel: &str) -> String {
    match (is_unified_service(service_base), build_channel) {
        (_, "stable") => "stable".to_owned(),
        (true, "beta") => "beta".to_owned(),
        _ => "dev".to_owned(),
    }
}

fn wire_channel_for<'a>(service_base: &str, feed_channel: &'a str) -> &'a str {
    if is_unified_service(service_base) && feed_channel == "stable" {
        "latest"
    } else {
        feed_channel
    }
}

fn initial_delay() -> Duration {
    env("QUATI_RUNE_UPDATE_INITIAL_DELAY_MS")
        .and_then(|v| v.parse::<u64>().ok())
        .map_or(DEFAULT_INITIAL_DELAY, Duration::from_millis)
}

fn manifest_timeout() -> Duration {
    #[cfg(debug_assertions)]
    if crate::build_channel() == "local"
        && let Some(ms) =
            env("QUATI_RUNE_MANIFEST_TIMEOUT_MS").and_then(|s| s.parse::<u64>().ok())
    {
        return Duration::from_millis(ms.max(50));
    }
    DEFAULT_MANIFEST_TIMEOUT
}

fn bundle_id_for_os() -> String {
    #[cfg(target_os = "macos")]
    {
        TEAM_BUNDLE_ID.to_owned()
    }
    #[cfg(target_os = "linux")]
    {
        linux_wm_class().to_owned()
    }
    #[cfg(windows)]
    {
        crate::windows_product()
            .map(|p| p.id().to_owned())
            .unwrap_or_else(|| TEAM_BUNDLE_ID.to_owned())
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        TEAM_BUNDLE_ID.to_owned()
    }
}

/// Builds Quati's `rune_update::config::UpdaterConfig`.
pub(crate) fn build_updater_config() -> RuneUpdaterConfig {
    let service = active_service_url();
    let build_ch = BuildChannel::parse(crate::build_channel());
    let feed_ch = feed_channel_for(&service, effective_build_channel());
    let version = crate::build_version();
    let user_agent = format!(
        "quati/{}/{version}/desktop",
        wire_channel_for(&service, &feed_ch)
    );
    let loopback_debug = cfg!(debug_assertions) && is_loopback_http(&service);

    let mut cfg = RuneUpdaterConfig::new(crate::build_info().product_name, version)
        .with_channels(build_ch, feed_ch)
        .with_legacy_env_prefix(LEGACY_ENV_PREFIX)
        .with_helper_prefix(HELPER_PREFIX)
        .with_user_agent(user_agent)
        .with_manifest_timeout(manifest_timeout());

    cfg.app_slug = "quati-rune".to_owned();
    cfg.bundle_id = bundle_id_for_os();
    cfg.initial_delay = initial_delay();
    cfg.check_interval = DEFAULT_CHECK_INTERVAL;
    cfg.auto_check = crate::auto_check_enabled();
    cfg.auto_install_on_ready = env("QUATI_RUNE_AUTO_INSTALL_ON_READY").as_deref() == Some("1");
    cfg.install_on_quit = crate::install_on_quit_enabled();
    cfg.updates_dir = crate::updates_dir();
    cfg.gui_exe_names = GUI_EXE_NAMES.iter().map(|s| (*s).to_owned()).collect();
    cfg.excluded_sibling_binaries = EXCLUDED_SIBLING_BINARIES
        .iter()
        .map(|s| (*s).to_owned())
        .collect();

    #[cfg(windows)]
    {
        cfg = cfg.with_companion_dll(win_install::DLL);
    }
    #[cfg(target_os = "macos")]
    {
        cfg.extra_warm_binaries = vec!["Contents/Resources/quati-cli".to_owned()];
    }
    #[cfg(target_os = "linux")]
    {
        cfg.extra_warm_binaries = vec![format!("share/{}/quati-cli", linux_package_name())];
    }

    let dev_build = is_dev_build();
    let mac_team = {
        #[cfg(target_os = "macos")]
        {
            if dev_build || (loopback_debug && debug_skip_gatekeeper()) {
                MacTeamPolicy::Disabled
            } else {
                MacTeamPolicy::TeamId(MAC_SIGNING_TEAM.to_owned())
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = loopback_debug;
            if dev_build {
                MacTeamPolicy::Disabled
            } else {
                MacTeamPolicy::TeamId(MAC_SIGNING_TEAM.to_owned())
            }
        }
    };

    let windows_publisher = {
        #[cfg(windows)]
        {
            if dev_build || loopback_debug {
                WindowsPublisherPolicy::Disabled
            } else {
                WindowsPublisherPolicy::AnyOf(
                    crate::windows::ACCEPTED_PUBLISHERS
                        .iter()
                        .map(|s| (*s).to_owned())
                        .collect(),
                )
            }
        }
        #[cfg(not(windows))]
        {
            if dev_build {
                WindowsPublisherPolicy::Disabled
            } else {
                WindowsPublisherPolicy::AnyOf(vec![crate::windows::EXPECTED_PUBLISHER.to_owned()])
            }
        }
    };

    // Dev builds require our Ed25519 signature on every target; other channels stay unsigned
    // until they have their own feed and key.
    let (ed25519_public_keys, signature_mode) = if dev_build {
        (
            dev_signing_public_key().into_iter().collect(),
            SignatureMode::Required,
        )
    } else {
        (Vec::new(), SignatureMode::Disabled)
    };
    cfg.trust = TrustPolicy {
        ed25519_public_keys,
        signature_mode,
        enforce_monotonic_sequence: dev_build,
        mac_team,
        windows_publisher,
    };
    cfg
}

pub(crate) fn build_feed(service: &str, feed_channel: &str) -> Arc<dyn Feed> {
    let unified = is_unified_service(service);
    let artifact = if unified { "desktop" } else { "desktop-rune" };
    let protocol = if unified {
        AnomalyProtocol::UnifiedApi
    } else {
        AnomalyProtocol::Auto
    };
    let inner: Arc<dyn Feed> = Arc::new(
        AnomalyFeed::new(service, "quati", artifact, feed_channel).with_protocol(protocol),
    );
    Arc::new(NotesFeed { inner })
}

/// Forwards feed checks while remembering the latest offer's manifest notes for the update prompt.
struct NotesFeed {
    inner: Arc<dyn Feed>,
}

impl Feed for NotesFeed {
    fn id(&self) -> &str {
        self.inner.id()
    }

    fn check(&self, ctx: &CheckCtx<'_>) -> Result<FeedOutcome, UpdateError> {
        let outcome = self.inner.check(ctx)?;
        if let FeedOutcome::Available(candidate) = &outcome {
            crate::state::record_offer_notes(
                candidate.offer.version.clone(),
                candidate.offer.notes.clone(),
            );
        }
        Ok(outcome)
    }

    fn external_artifact_url(&self, ctx: &CheckCtx<'_>, target_slug: &str) -> Option<String> {
        self.inner.external_artifact_url(ctx, target_slug)
    }

    fn with_channel(
        &self,
        channel: &str,
        version_policy: VersionPolicy,
    ) -> Option<Arc<dyn Feed>> {
        self.inner
            .with_channel(channel, version_policy)
            .map(|inner| Arc::new(NotesFeed { inner }) as Arc<dyn Feed>)
    }
}

/// Parses a raw `rune-update` apply-failure string (`"Could not install <ver>: <why>"` on
/// macOS/Linux or `"Failed to install update <ver>: <why>"` on Windows) and formats it once
/// through Quati's localized `rune.updater.applyFailed` template.
pub(crate) fn format_raw_apply_error(err: &str) -> Option<String> {
    let rest = err
        .strip_prefix("Could not install ")
        .or_else(|| err.strip_prefix("Failed to install update "))?;
    let (version, why) = rest.split_once(": ")?;
    Some(
        quati_i18n::t!(
            "rune.updater.applyFailed",
            version = version,
            why = crate::default_plain_error(why)
        )
        .to_string(),
    )
}

/// Formats an apply-failure or updater error string once, preserving already-localized text.
pub(crate) fn format_apply_error(err: &str) -> String {
    format_raw_apply_error(err).unwrap_or_else(|| crate::plain_error(err))
}

/// Host hooks wiring profile lease, URL policy, `harness_log`, and user-facing error formatting.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct QuatiUpdateHooks;

impl UpdateHooks for QuatiUpdateHooks {
    fn holds_profile(&self) -> ProfileLease {
        match quati_storage::holds_profile() {
            Some(true) => ProfileLease::Held,
            Some(false) => ProfileLease::NotHeld,
            None => ProfileLease::Unknown,
        }
    }

    fn preflight_external_url(&self, url: &str) -> Result<(), String> {
        if !browser_policy::is_safe_os_external_url(url) || !allowed_update_url(url) {
            return Err(format!("refusing unsafe external download URL: {url}"));
        }
        Ok(())
    }

    fn open_external_url(&self, url: &str) -> Result<ExternalOpen, String> {
        if harness_log::record("openExternal", &[("url", url)]) {
            Ok(ExternalOpen::Handled)
        } else {
            Ok(ExternalOpen::UseSystemDefault)
        }
    }

    fn format_error(&self, err: &str) -> String {
        format_apply_error(err)
    }
}
