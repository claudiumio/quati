//! Row lookup and family costs for a large session catalog.

pub use quati_runtime::catalog::*;

pub(crate) static CATALOG: quati_kernel::Slot<Catalog> = quati_kernel::Slot::new();
