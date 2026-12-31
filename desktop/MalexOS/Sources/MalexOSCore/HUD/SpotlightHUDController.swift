import AppKit
import SwiftUI

private final class KeyableSpotlightPanel: NSPanel {
    var onCancelOperation: (() -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func cancelOperation(_ sender: Any?) {
        if let onCancelOperation {
            onCancelOperation()
        } else {
            orderOut(sender)
        }
    }
}

@MainActor
public final class SpotlightHUDController: NSObject, SpotlightControlling, NSWindowDelegate {
    private let dispatcher: QuickActionDispatcher
    private let frontmostContextProvider: () async -> (title: String?, url: String?)
    private let model = SpotlightHUDModel()

    private var panel: KeyableSpotlightPanel?
    private var hostingController: NSHostingController<SpotlightHUDView>?
    private var resignObserver: NSObjectProtocol?
    private var closeWorkItem: DispatchWorkItem?
    private var contextLoadTask: Task<Void, Never>?

    public init(
        dispatcher: QuickActionDispatcher,
        frontmostContextProvider: @escaping () async -> (title: String?, url: String?) = { (nil, nil) }
    ) {
        self.dispatcher = dispatcher
        self.frontmostContextProvider = frontmostContextProvider
        super.init()
    }

    public func toggleSpotlight() {
        if panel?.isVisible == true {
            dismiss()
        } else {
            present()
        }
    }

    public func windowDidResignKey(_ notification: Notification) {
        dismiss()
    }

    private func present() {
        closeWorkItem?.cancel()
        contextLoadTask?.cancel()
        model.resetForOpen(title: nil, url: nil)

        let panel = ensurePanel()
        position(panel)
        panel.delegate = self
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        observeResign(panel)
        loadFrontmostContext()
    }

    private func dismiss() {
        closeWorkItem?.cancel()
        closeWorkItem = nil
        contextLoadTask?.cancel()
        contextLoadTask = nil
        if let resignObserver {
            NotificationCenter.default.removeObserver(resignObserver)
            self.resignObserver = nil
        }
        panel?.orderOut(nil)
        model.isSaving = false
    }

    private func loadFrontmostContext() {
        contextLoadTask?.cancel()
        contextLoadTask = Task { [weak self] in
            guard let self else { return }
            let context = await self.frontmostContextProvider()
            guard !Task.isCancelled, self.panel?.isVisible == true else { return }
            self.model.contextTitle = context.title
            self.model.contextURL = context.url
            if self.model.mode == .link {
                self.model.applyLinkContextIfNeeded()
            }
            if let panel = self.panel {
                self.position(panel)
            }
        }
    }

    private func ensurePanel() -> KeyableSpotlightPanel {
        if let panel { return panel }

        let view = SpotlightHUDView(
            model: model,
            onSubmit: { [weak self] in self?.submit() },
            onHydrate: { [weak self] in self?.hydrate() },
            onCancel: { [weak self] in self?.dismiss() },
            onModeChange: { [weak self] mode in self?.changeMode(mode) }
        )
        let hosting = NSHostingController(rootView: view)
        hosting.view.wantsLayer = true
        hosting.view.layer?.backgroundColor = NSColor.clear.cgColor
        hostingController = hosting

        let panel = KeyableSpotlightPanel(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 196),
            styleMask: [.nonactivatingPanel, .borderless, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.contentViewController = hosting
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.delegate = self
        panel.onCancelOperation = { [weak self] in
            self?.dismiss()
        }
        self.panel = panel
        return panel
    }

    private func position(_ panel: NSPanel) {
        let screen = NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let fitting = hostingController?.view.fittingSize ?? NSSize(width: 520, height: 196)
        let width = max(fitting.width, 520)
        let height = max(fitting.height, 168)
        let x = visible.midX - width / 2
        let y = visible.maxY - (visible.height / 3) - (height / 2)
        panel.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
    }

    private func observeResign(_ panel: NSPanel) {
        if let resignObserver {
            NotificationCenter.default.removeObserver(resignObserver)
        }
        resignObserver = NotificationCenter.default.addObserver(
            forName: NSWindow.didResignKeyNotification,
            object: panel,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.dismiss()
            }
        }
    }

    private func changeMode(_ mode: SpotlightHUDMode) {
        model.mode = mode
        model.feedback = nil
        if mode == .link {
            model.applyLinkContextIfNeeded()
            if model.contextTitle == nil && model.contextURL == nil {
                loadFrontmostContext()
            }
        }
        if let panel {
            position(panel)
        }
    }

    private func submit() {
        guard !model.isSaving else { return }
        model.isSaving = true
        model.feedback = nil
        model.feedbackIsError = false

        Task { [weak self] in
            guard let self else { return }
            let result: Result<DesktopStatus?, Error>
            switch self.model.mode {
            case .note:
                result = await self.dispatcher.captureNote(self.model.text)
            case .task:
                result = await self.dispatcher.captureTask(self.model.text)
            case .link:
                result = await self.dispatcher.saveVaultLink(
                    title: self.model.linkTitle,
                    url: self.model.linkURL,
                    notes: self.model.linkNotes
                )
            }

            switch result {
            case .success:
                self.model.feedback = "Saved"
                self.model.feedbackIsError = false
                self.model.isSaving = false
                let work = DispatchWorkItem { [weak self] in
                    self?.dismiss()
                }
                self.closeWorkItem = work
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: work)
            case .failure(let error):
                self.model.isSaving = false
                self.model.feedbackIsError = true
                self.model.feedback = error.localizedDescription
            }
        }
    }

    private func hydrate() {
        guard !model.isSaving else { return }
        model.isSaving = true
        Task { [weak self] in
            guard let self else { return }
            let result = await self.dispatcher.hydrateBottle()
            self.model.isSaving = false
            switch result {
            case .success:
                self.model.feedback = "Saved"
                self.model.feedbackIsError = false
            case .failure(let error):
                self.model.feedbackIsError = true
                self.model.feedback = error.localizedDescription
            }
        }
    }
}
