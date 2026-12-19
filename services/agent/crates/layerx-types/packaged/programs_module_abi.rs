// Generated from include/layerx/programs.h by build.rs. Do not edit.

/// Every Programs module ABI version the kernel header allocates, in header order.
pub const VERSIONS: [(&str, u32); 5] = [
    ("LX_PROGRAMS_ABI_VERSION", 1),
    ("LX_PROGRAMS_ACCOUNT_ABI_VERSION", 2),
    ("LX_PROGRAMS_SANDBOX_ABI_VERSION", 3),
    ("LX_PROGRAMS_SANDBOX_DESTROY_ABI_VERSION", 4),
    ("LX_PROGRAMS_GUEST_ABI_V5_VERSION", 5),
];

/// The version the kernel header allocates to `LX_PROGRAMS_ABI_VERSION`.
pub const INITIAL: u32 = 1;

/// The version the kernel header allocates to `LX_PROGRAMS_ACCOUNT_ABI_VERSION`.
pub const ACCOUNT: u32 = 2;

/// The version the kernel header allocates to `LX_PROGRAMS_SANDBOX_ABI_VERSION`.
pub const SANDBOX: u32 = 3;

/// The version the kernel header allocates to
/// `LX_PROGRAMS_SANDBOX_DESTROY_ABI_VERSION`, the default hosted registration.
pub const SANDBOX_DESTROY: u32 = 4;

/// The hosted version-five module registration, sharing the header allocation
/// `LX_PROGRAMS_GUEST_ABI_V5_VERSION`; guest ABI support is validated separately.
pub const GUEST_ABI_V5: u32 = 5;

/// The highest Programs module ABI version the hosted kernel registers.
pub const CURRENT: u32 = 5;
