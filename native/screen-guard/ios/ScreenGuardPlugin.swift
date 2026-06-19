import Foundation
import Capacitor
import UIKit

@objc(ScreenGuardPlugin)
public class ScreenGuardPlugin: CAPPlugin {
    private var overlayWindow: UIWindow?
    private var enabled = false

    @objc func enable(_ call: CAPPluginCall) {
        if enabled { call.resolve(); return }
        enabled = true
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(applyOverlay),
                       name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(removeOverlay),
                       name: UIApplication.didBecomeActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(captureChanged),
                       name: UIScreen.capturedDidChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(screenshotTaken),
                       name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        DispatchQueue.main.async { self.captureChanged() }
        call.resolve()
    }

    @objc func disable(_ call: CAPPluginCall) {
        enabled = false
        NotificationCenter.default.removeObserver(self)
        DispatchQueue.main.async { self.removeOverlay() }
        call.resolve()
    }

    @objc private func captureChanged() {
        if UIScreen.main.isCaptured { applyOverlay() } else { removeOverlay() }
    }

    @objc private func screenshotTaken() {
        notifyListeners("screenshot", data: [:])
    }

    @objc private func applyOverlay() {
        guard overlayWindow == nil,
              let scene = UIApplication.shared.connectedScenes
                .first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene
        else { return }
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.backgroundColor = .black
        let blur = UIBlurEffect(style: .dark)
        let view = UIVisualEffectView(effect: blur)
        view.frame = window.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let label = UILabel()
        label.text = "Exam content hidden"
        label.textColor = .white
        label.font = .boldSystemFont(ofSize: 18)
        label.translatesAutoresizingMaskIntoConstraints = false
        view.contentView.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
        window.addSubview(view)
        window.makeKeyAndVisible()
        overlayWindow = window
    }

    @objc private func removeOverlay() {
        overlayWindow?.isHidden = true
        overlayWindow = nil
    }
}
