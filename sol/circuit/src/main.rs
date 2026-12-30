fn main() {
    #[cfg(not(target_arch = "wasm32"))]
    selora_lab::run()
}
