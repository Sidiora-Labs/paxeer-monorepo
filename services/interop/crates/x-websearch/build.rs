use std::process::Command;

fn git(args: &[&str]) -> Option<String> {
    let result = Command::new("git").args(args).output().ok()?;
    result.status.success().then(|| {
        String::from_utf8_lossy(&result.stdout).trim().to_owned()
    })
}

fn main() {
    println!("cargo:rerun-if-env-changed=PAXEER_X_SOURCE_REVISION");
    let revision = std::env::var("PAXEER_X_SOURCE_REVISION")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| {
            let head = git(&["rev-parse", "--git-path", "HEAD"])?;
            println!("cargo:rerun-if-changed={head}");
            if let Some(branch) = git(&["symbolic-ref", "-q", "HEAD"]) {
                let reference = git(&["rev-parse", "--git-path", &branch])?;
                println!("cargo:rerun-if-changed={reference}");
            }
            git(&["rev-parse", "--verify", "HEAD"])
        });
    if let Some(hash) = revision {
        assert!(
            hash.len() == 40 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()),
            "PAXEER_X_SOURCE_REVISION must be a full commit hash"
        );
        println!("cargo:rustc-env=PAXEER_X_SOURCE_REVISION={hash}");
    } else {
        println!("cargo:warning=No source revision available for x-websearch");
    }
}
