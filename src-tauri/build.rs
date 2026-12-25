fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_FEATURE_MAC_APP_STORE").is_ok() {
        let out_dir = std::env::var("OUT_DIR").unwrap();
        let obj = format!("{out_dir}/StoreKitBridge.o");
        let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_else(|_| "arm64".into());
        let swift_arch = if arch == "aarch64" { "arm64" } else { "x86_64" };
        let status = std::process::Command::new("swiftc")
            .args([
                "-c",
                "swift/StoreKitBridge.swift",
                "-o",
                &obj,
                "-target",
                &format!("{swift_arch}-apple-macosx14.0"),
                "-parse-as-library",
            ])
            .status()
            .expect("failed to run swiftc");
        assert!(status.success(), "swiftc failed compiling StoreKitBridge.swift");
        println!("cargo:rustc-link-arg={obj}");
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
        println!("cargo:rustc-link-search=native=/usr/lib/swift");
        println!("cargo:rustc-link-lib=framework=StoreKit");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rerun-if-changed=swift/StoreKitBridge.swift");
    }

    tauri_build::build()
}
