//! Keep the published crate in sync with the other guest languages.

#[test]
fn shared_guest_inputs_match() {
    assert_eq!(
        layerx_program_sdk::abi::SHARED_ABI_MANIFEST_TSV,
        include_str!("../../abi-manifest.tsv")
    );
    assert_eq!(
        include_bytes!("../vectors/capability-boundary.kvx"),
        include_bytes!("../../vectors/capability-boundary.kvx")
    );
}

#[test]
fn documented_program_matches_the_example() {
    assert!(include_str!("../README.md").contains(include_str!("../examples/quickstart/guest.rs")));
}
