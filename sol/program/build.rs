fn main() {
    if std::env::var("PROFILE").unwrap() == "release"
        && (cfg!(feature = "mock-check") || cfg!(feature = "test-pool"))
    {
        panic!("mock-check and test-pool cannot be enabled in a release build");
    }
}
