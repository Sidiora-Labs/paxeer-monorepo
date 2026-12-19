#[test]
fn packaged_inputs_match_the_workspace() {
    assert_eq!(
        include_str!("../packaged/COMPATIBILITY.md"),
        include_str!("../../../../../docs/agent/COMPATIBILITY.md")
    );
    assert_eq!(
        include_str!("../packaged/binding_shape.rs"),
        include_str!("../../../../../tools/platform/cli/src/install/binding_shape.rs")
    );
}
