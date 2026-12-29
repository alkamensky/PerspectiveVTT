fn main() {
    println!("cargo:rerun-if-changed=src/windows.cpp");
    println!("cargo:rerun-if-changed=src/icon.ico");
    println!("cargo:rerun-if-changed=src/app.rc");
    cc::Build::new()
        .cpp(true)
        .file("src/windows.cpp")
        .flag("/std:c++17")
        .flag("/EHsc")
        .flag("/utf-8")
        .compile("audio");
    for n in [
        "ole32",
        "oleaut32",
        "uuid",
        "mmdevapi",
        "mfplat",
        "mfreadwrite",
        "mfuuid",
        "shell32",
        "comdlg32",
        "user32",
    ] {
        println!("cargo:rustc-link-lib={n}");
    }
    let out = std::env::var("OUT_DIR").unwrap() + "/app.res";
    let path = std::path::Path::new(r"C:\Program Files (x86)\Windows Kits\10\bin");
    let rc = path
        .read_dir()
        .unwrap()
        .flatten()
        .map(|d| d.path().join("x64/rc.exe"))
        .filter(|p| p.exists())
        .max()
        .expect("Windows SDK rc.exe");
    assert!(std::process::Command::new(rc)
        .args(["/nologo", "/fo", &out, "src/app.rc"])
        .status()
        .unwrap()
        .success());
    println!("cargo:rustc-link-arg-bin=replika={out}");
}
