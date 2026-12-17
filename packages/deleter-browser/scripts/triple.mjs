// The Rust-style target triple Tauri's externalBin expects as the file suffix.
const { platform, arch } = process;
const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : null;
if (!cpu) throw new Error(`unsupported CPU ${arch}`);
const os = { darwin: "apple-darwin", linux: "unknown-linux-gnu", win32: "pc-windows-msvc" }[platform];
if (!os) throw new Error(`unsupported OS ${platform}`);
process.stdout.write(`${cpu}-${os}${platform === "win32" ? ".exe" : ""}\n`);
