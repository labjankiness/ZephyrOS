# Changelog

All notable changes to ZephyrOS are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). No public release
has been tagged yet; everything below is under **Unreleased** until `v0.x.0`.

## [Unreleased]

### Added
- Multi-edition build system (Core, Scholar, Dev, SOC, Lite) with a shared
  `editions/base/` and per-edition overlays; each edition bundles an Ollama model
  pulled on first boot.
- `zephyros-ai` CLI wrapper in the base edition.
- TUI installer (`zephyros-install`) for standalone installs.
- `zephyros-monitor` system dashboard and vendored `tfm` file manager.
- Tag-triggered release workflow (`.github/workflows/release.yml`): builds all
  editions, SHA-256/SHA-512 checksums, optional GPG signing, auto-generated
  release notes.
- Key management policy ([KEYS.md](KEYS.md)), [USER-GUIDE.md](USER-GUIDE.md),
  [DEVELOPER-GUIDE.md](DEVELOPER-GUIDE.md).
- Project website (`docs/index.html`) with light/dark toggle, community links
  and system requirements.
- GitHub issue templates (bug report, feature request).
- Phase 3 (bare-metal) scaffolding.

### Changed
- ISO squashfs compression switched from xz to zstd for faster CI builds.
- Lite edition browser replaced: Midori (removed from Arch repos) → Falkon.
- Build scripts and repo normalized to LF line endings (`.gitattributes`).

### Fixed
- Base package list: removed AUR/nonexistent packages; added missing archiso
  airootfs configs and `mkinitcpio-archiso`.
- `pacman.conf` stale `Include` and `[community]` repo.
- CI build dependencies, `mkarchiso` root requirement, and `profiledef.sh`
  quoting.
- VM scripts: OVMF auto-detection, NVRAM template initialization, WSL/KVM
  fallbacks, CRLF in `vm.env`, and `virtio-vga` syntax for newer QEMU
  (`VM_GL=on/off`).

### Known issues
- Secure Boot (`OVMF_CODE_4M.secboot.fd`) cannot be verified on WSL2/nested-KVM
  hosts: firmware raises `#UD` when virtio devices are attached. Test on a native
  Linux host. See [ROADMAP.md](ROADMAP.md).
- Boot chain uses development MOK keys; production shim signing by the Microsoft
  UEFI CA is pending.

[Unreleased]: https://github.com/labjankiness/ZephyrOS/commits/main
