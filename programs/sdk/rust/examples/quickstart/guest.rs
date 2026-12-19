#![no_std]

use layerx_program_sdk::{entrypoint, program, trap_on_panic, CallResult, ProgramError};

trap_on_panic!();
program!(low_byte);
entrypoint!(length);

fn low_byte(input: i64) -> Result<i64, ProgramError> {
    Ok(input & 255)
}

fn length(input: &[u8]) -> Result<CallResult, ProgramError> {
    // The SDK admits at most 1 MiB.
    CallResult::new(input.len() as u32)
}
