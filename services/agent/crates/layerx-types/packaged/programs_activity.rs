// Generated from include/layerx/programs.h by build.rs. Do not edit.

/// The protocol module every Programs activity type of the kernel header carries.
pub const MODULE_ID: u16 = 9;

/// Every Programs activity type the kernel header allocates, in header order.
pub const ORDINALS: [(&str, u16); 10] = [
    ("LX_PROGRAMS_DEPLOY", 1),
    ("LX_PROGRAMS_UPGRADE", 2),
    ("LX_PROGRAMS_CALL", 3),
    ("LX_PROGRAMS_REGISTRY", 4),
    ("LX_PROGRAMS_TRANSFER", 5),
    ("LX_PROGRAMS_ACCOUNT", 6),
    ("LX_PROGRAMS_WIND_DOWN", 7),
    ("LX_PROGRAMS_SANDBOX", 9),
    ("LX_PROGRAMS_SANDBOX_DESTROY", 10),
    ("LX_PROGRAMS_STORAGE_RETIREMENT", 11),
];

/// The ordinal the kernel header allocates to `LX_PROGRAMS_DEPLOY`.
pub const DEPLOY_ORDINAL: u16 = 1;

/// The ordinal the kernel header allocates to `LX_PROGRAMS_UPGRADE`.
pub const UPGRADE_ORDINAL: u16 = 2;

/// The ordinal the kernel header allocates to `LX_PROGRAMS_CALL`.
pub const CALL_ORDINAL: u16 = 3;

/// The one-byte ledger operation tag the kernel binds into a call receipt.
pub const CALL_OPERATION: u8 = 3;

/// The ordinal the kernel header allocates to `LX_PROGRAMS_ACCOUNT`.
pub const ACCOUNT_ORDINAL: u16 = 6;
