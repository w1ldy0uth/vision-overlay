use std::{env, fs, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=vision.ico");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let rc = out.join("vision.rc");
    let res = out.join("vision.res");
    fs::write(&rc, "1 ICON \"vision.ico\"\n").unwrap();
    // Cargo can find MSVC even when launched outside the Developer Command Prompt.
    let mut compilers = vec![PathBuf::from("rc.exe")];
    if let Some(dir) = env::var_os("ProgramFiles(x86)") {
        let bin = PathBuf::from(dir).join("Windows Kits/10/bin");
        let mut paths: Vec<_> = fs::read_dir(bin)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path().join("x64/rc.exe"))
            .filter(|p| p.is_file())
            .collect();
        paths.sort();
        compilers.extend(paths.into_iter().rev());
    }
    for compiler in compilers {
        if let Ok(status) = Command::new(compiler)
            .arg("/nologo")
            .arg("/fo")
            .arg(&res)
            .arg(&rc)
            .status()
        {
            assert!(status.success(), "Unable to compile Vision Overlay icon");
            println!("cargo:rustc-link-arg-bin=VisionOverlay={}", res.display());
            return;
        }
    }
    panic!("Install Windows SDK or put rc.exe on PATH to compile Vision Overlay");
}
