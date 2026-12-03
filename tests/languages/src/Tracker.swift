import AppKit

/// A tracker { with a brace in a doc comment
final class WindowTracker: NSObject {
    private var timer: Timer?
    let note = "func fake() { not a function }"

    init(app: NSApplication) {
        super.init()
        bind(app)
    }

    @objc func bind(_ app: NSApplication) {
        if app.isActive { place() }
    }

    private static func place() -> Bool { true }

    struct Snapshot {
        func describe() -> String { "x" }
    }
}

extension WindowTracker {
    func pause() { timer?.invalidate() }
}

func freeHelper(x: Int) -> Int { x * 2 }
