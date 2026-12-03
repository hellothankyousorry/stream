// Release builds must not open a console window. Debug builds keep it, because
// a stack trace you cannot read is the same as no stack trace.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    stream_desktop::run()
}
