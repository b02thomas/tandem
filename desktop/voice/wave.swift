// The listening indicator: a small Tandem sphere that rides beside the cursor while ⌃⌥ is talking, so nothing else
// pops up. It swells and brightens with the mic level (more than on the page: here it's the only sign that you're
// heard). After letting go it keeps following and turns faster until the sidekick starts answering (handoff), which
// then appears on that spot and stays put. Never takes the mouse, follows the cursor across screens. The same drawing
// as ui/sphere.js ("mond", its small size), in the colours the page sends (setLook).
import AppKit
import QuartzCore

final class Wave {
    private static let size: CGFloat = 34

    private var panel: NSPanel
    private var sphere: SphereView
    private var look = SphereLook()
    private var level: CGFloat = 0, target: CGFloat = 0
    private var shown = false, thinking = false, hidden = false
    private var waitID = 0
    private var lastOrigin = NSPoint(x: -1, y: -1)
    // The displays the panel was built for, and the observer that notices when they change.
    private var builtScreens: [ScreenKey] = []
    private var screenObserver: NSObjectProtocol?

    init() {
        (panel, sphere) = Self.build(look)
        builtScreens = currentScreenKeys()
        screenObserver = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            self?.rebuildIfScreensChanged()
        }
    }

    deinit { if let o = screenObserver { NotificationCenter.default.removeObserver(o) } }

    private static func build(_ look: SphereLook) -> (NSPanel, SphereView) {
        let size = NSSize(width: Self.size, height: Self.size)
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        // Above the drawing layer (ink.swift), so it stays visible while marking the screen.
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.popUpMenu.rawValue + 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.alphaValue = 0
        panel.setAccessibilityLabel("Tandem is listening")

        let view = SphereView(frame: NSRect(origin: .zero, size: size))
        view.look = look
        view.wantsLayer = true
        panel.contentView = view
        return (panel, view)
    }

    /// A panel made for another set of displays can sit at alpha 1 and never be on screen, so when the displays change
    /// it is built again (never with no display attached). If the sphere was showing, the new one takes its place at once.
    private func rebuildIfScreensChanged() {
        let now = currentScreenKeys()
        guard screensChanged(built: builtScreens, now: now) else { return }
        let old = panel
        old.orderOut(nil)
        old.contentView = nil
        (panel, sphere) = Self.build(look)
        builtScreens = now
        lastOrigin = NSPoint(x: -1, y: -1)
        if shown {
            tick() // places it and draws it, so no frame shows an empty panel
            panel.orderFrontRegardless()
            panel.alphaValue = hidden ? 0 : 1
        }
    }

    /// The sphere's colours from the settings: four stops from its dark side to the light, and whether it's on white.
    func setLook(stops: [[Double]], light: Bool) {
        guard stops.count == 4, stops.allSatisfy({ $0.count == 3 }) else { return }
        look = SphereLook(stops: stops, light: light)
        sphere.look = look
    }

    /// Off while the notch capsule shows the listening instead (the page draws it there, not beside the cursor).
    var off = false

    func show() {
        if off { hide(); return }
        thinking = false; level = 0; target = 0
        rebuildIfScreensChanged()
        if !shown {
            shown = true
            lastOrigin = NSPoint(x: -1, y: -1)
            tick()
            panel.orderFrontRegardless()
        }
        fade(to: hidden ? 0 : 1)
    }

    /// Let go: the words are being worked out, then the answer is on its way.
    func think() {
        if off { hide(); return }
        if shown { thinking = true }
    }

    /// The words went off: keep the sphere until the sidekick's answer appears (handoff).
    func awaitAnswer() {
        if off { hide(); return }
        guard shown else { return }
        waitID += 1
        let id = waitID
        // A search can take a while; the app hands off (or the turn ends) well before this.
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { [weak self] in if self?.waitID == id { self?.hide() } }
    }

    /// The answer is showing: this one goes. Not while it's still listening (thinking is false until they let go): a turn
    /// cut short by talking again ends right after the mic opens, and its answer mustn't take the sphere away.
    func handoff() {
        guard shown, thinking else { return }
        hide()
    }

    func hide() {
        guard shown else { return }
        shown = false
        waitID += 1
        fade(to: 0) { [weak self] in if let self, !self.shown { self.panel.orderOut(nil) } }
    }

    /// Out of the way while the marked area is captured, so it isn't in the picture.
    func setHidden(_ on: Bool) {
        hidden = on
        panel.alphaValue = on || !shown ? 0 : 1
    }

    func setLevel(_ v: Double) { target = max(target, CGFloat(v)) }

    private func fade(to a: CGFloat, then done: (() -> Void)? = nil) {
        NSAnimationContext.runAnimationGroup({ c in
            c.duration = 0.14
            panel.animator().alphaValue = a
        }, completionHandler: done)
    }

    /// Right of the arrow, centred on its middle; flips left or up near a screen edge.
    private func place() {
        let m = NSEvent.mouseLocation
        guard let f = (NSScreen.screens.first { NSMouseInRect(m, $0.frame, false) } ?? NSScreen.main)?.frame else { return }
        var x = m.x + 18, y = m.y - 12 - Self.size / 2
        if x + Self.size > f.maxX - 2 { x = m.x - 8 - Self.size }
        if y < f.minY + 2 { y = m.y + 8 }
        let o = NSPoint(x: x.rounded(), y: y.rounded())
        if o != lastOrigin { lastOrigin = o; panel.setFrameOrigin(o) }
    }

    /// Every frame (60 Hz, from the voice helper's tick).
    func tick() {
        guard shown else { return }
        place()
        level += (target - level) * (target > level ? 0.55 : 0.12)
        target *= 0.9
        sphere.step(level: Double(level), thinking: thinking, still: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    }
}

struct SphereLook {
    var stops: [[Double]] = [[74, 54, 34], [150, 112, 66], [206, 172, 122], [240, 226, 202]] // amber, the default
    var light = false
}

/// ui/sphere.js "mond" at its small size, in Core Graphics: points on a golden spiral, one side in the light. Its
/// numbers (288 points, their size, 0.7 tempo, 1.05 and 1.25 light) are LOOK.mond there: change them together.
final class SphereView: NSView {
    var look = SphereLook() { didSet { needsDisplay = true } }
    private var time = 1.0, spin = 0.6, turnSpeed = 0.22, level = 0.3, light = [0.2, 0.1], last = 0.0
    override var isFlipped: Bool { true } // y down, as on the page

    private static let points: [(p: [Double], patch: Double)] = (0 ..< 288).map { i in
        let y = 1 - 2 * (Double(i) + 0.5) / 288, r = sqrt(1 - y * y), a = Double.pi * (3 - sqrt(5)) * Double(i)
        let p = [cos(a) * r, y, sin(a) * r], q = p.map { $0 * 1.7 }
        // The faint, uneven patches of the moon.
        return (p, max(0, fold(q[0], q[1], q[2], 3) * 0.72 + fold(q[0] * 2.1 + 3, q[1] * 2.1, q[2] * 2.1 - 5, 4.2) * 0.28))
    }
    private static func fold(_ x: Double, _ y: Double, _ z: Double, _ t: Double) -> Double {
        let a = sin(x * 1.9 + t * 0.7 + 1.4 * sin(y * 1.6 - t * 0.4))
        let b = sin(y * 2.3 - t * 0.5 + 1.3 * sin(z * 1.8 + t * 0.3))
        let c = sin(z * 2.1 + t * 0.6 + 1.2 * sin(x * 2 + t * 0.5))
        return (a + b + c) / 3
    }

    func step(level now: Double, thinking: Bool, still: Bool) {
        let t = uptime(), dt = min(0.1, t - last)
        last = t
        if !still {
            time += dt * 0.7
            turnSpeed += ((thinking ? 0.7 : 0.22) - turnSpeed) * (1 - exp(-dt * 8))
            spin += turnSpeed * dt * 0.7
        }
        level = thinking ? 0 : min(1, now * 1.3)
        light = still ? [-0.5, -0.45] : [cos(time * 0.5) * 0.7, sin(time * 0.63) * 0.55]
        needsDisplay = true
    }

    override func draw(_ dirty: NSRect) {
        guard let g = NSGraphicsContext.current?.cgContext else { return }
        let px = Double(bounds.width), c = px / 2, disc = bounds.insetBy(dx: 1, dy: 1)
        g.setFillColor(look.light ? CGColor(gray: 1, alpha: 1) : CGColor(gray: 0x0a / 255, alpha: 1))
        g.fillEllipse(in: disc)
        g.setStrokeColor(look.light ? CGColor(gray: 0, alpha: 0.15) : CGColor(gray: 1, alpha: 0.17))
        g.setLineWidth(1)
        g.strokeEllipse(in: disc)
        let l = [light[0] * 1.5, light[1] * 1.5, 0.32], m = sqrt(l[0] * l[0] + l[1] * l[1] + l[2] * l[2])
        let cy = cos(spin), sy = sin(spin), cp = cos(-0.35), sp = sin(-0.35)
        let turned = Self.points.map { o -> (x: Double, y: Double, z: Double, patch: Double) in
            let x = o.p[0] * cy + o.p[2] * sy, z = -o.p[0] * sy + o.p[2] * cy
            return (x, o.p[1] * cp - z * sp, o.p[1] * sp + z * cp, o.patch)
        }
        for front in [false, true] {
            for p in turned where (p.z >= 0) == front {
                let k = max(0, min(1, ((p.x * l[0] + p.y * l[1] + p.z * l[2]) / m + 0.18) / 1.13)), lit = k * k * (3 - 2 * k)
                let q = 2.5 / (2.5 - p.z * 0.45), r = px * (0.38 + level * 0.04) * q
                let shade = max(0, 0.1 + lit * 2.75 - p.patch * lit * 0.9 + (look.light ? 0.75 : 0.45) + p.z * 0.45 - (front ? 0 : 0.25) + level * 0.8) * (look.light ? 1.25 : 1.05)
                let alpha = (0.544 + lit * 0.456) * (front ? 0.86 + 0.14 * p.z : 0.5 + p.z * 0.34)
                let dot = max(0.6, px / 43) / sqrt(1.6) * (0.86 + lit * 0.2) * q * (0.86 + p.z * 0.24)
                g.setFillColor(color(shade, max(0, min(1, alpha))))
                g.fillEllipse(in: CGRect(x: c + p.x * r - dot, y: c + p.y * r - dot, width: dot * 2, height: dot * 2))
            }
        }
    }

    private func color(_ shade: Double, _ alpha: Double) -> CGColor {
        let v = min(3, shade), i = min(2, Int(v)), k = v - Double(i)
        let c = (0 ..< 3).map { CGFloat((look.stops[i][$0] + (look.stops[i + 1][$0] - look.stops[i][$0]) * k) / 255) }
        return CGColor(srgbRed: c[0], green: c[1], blue: c[2], alpha: CGFloat(alpha))
    }
}
