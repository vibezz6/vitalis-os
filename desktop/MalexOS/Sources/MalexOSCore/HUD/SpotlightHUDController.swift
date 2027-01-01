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
    private let api: DesktopAPIClienting?
    private let onOpenResult: (String) -> Void
    private let onLockInStarted: (SpotlightLockInSelection) -> Void
    private let frontmostContextProvider: () async -> (title: String?, url: String?)
    private let model = SpotlightHUDModel()

    private var panel: KeyableSpotlightPanel?
    private var hostingController: NSHostingController<SpotlightHUDView>?
    private var resignObserver: NSObjectProtocol?
    private var keyMonitor: Any?
    private var closeWorkItem: DispatchWorkItem?
    private var contextLoadTask: Task<Void, Never>?
    private var searchTask: Task<Void, Never>?

    public init(
        dispatcher: QuickActionDispatcher,
        api: DesktopAPIClienting? = nil,
        onOpenResult: @escaping (String) -> Void = { _ in },
        onLockInStarted: @escaping (SpotlightLockInSelection) -> Void = { _ in },
        frontmostContextProvider: @escaping () async -> (title: String?, url: String?) = { (nil, nil) }
    ) {
        self.dispatcher = dispatcher
        self.api = api
        self.onOpenResult = onOpenResult
        self.onLockInStarted = onLockInStarted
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

    public func updateHabits(_ items: [DesktopStatus.HabitItem]) {
        model.habits = items
        if let panel, panel.isVisible {
            position(panel)
        }
    }

    public func updateOpenMits(_ items: [DesktopStatus.OpenMitItem], localHour: Int) {
        model.openMits = items
        model.localHour = localHour
        if let panel, panel.isVisible {
            position(panel)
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
        installKeyMonitor()
        loadFrontmostContext()
    }

    private func dismiss() {
        closeWorkItem?.cancel()
        closeWorkItem = nil
        contextLoadTask?.cancel()
        contextLoadTask = nil
        searchTask?.cancel()
        searchTask = nil
        if let resignObserver {
            NotificationCenter.default.removeObserver(resignObserver)
            self.resignObserver = nil
        }
        removeKeyMonitor()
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
            onModeChange: { [weak self] mode in self?.changeMode(mode) },
            onToggleHabit: { [weak self] habitId, completed in
                self?.toggleHabit(habitId: habitId, completed: completed)
            },
            onSearchQueryChange: { [weak self] in
                self?.scheduleSearch()
            },
            onMoveSearchSelection: { [weak self] delta in
                self?.model.moveSearchSelection(delta)
            },
            onOpenSearchResult: { [weak self] result in
                self?.openSearchResult(result)
            }
        )
        let hosting = NSHostingController(rootView: view)
        hosting.view.wantsLayer = true
        hosting.view.layer?.backgroundColor = NSColor.clear.cgColor
        hostingController = hosting

        let panel = KeyableSpotlightPanel(
            contentRect: NSRect(x: 0, y: 0, width: 580, height: 220),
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
        let fitting = hostingController?.view.fittingSize ?? NSSize(width: 580, height: 220)
        let width: CGFloat = 580
        let height = max(fitting.height, 188)
        let x = visible.midX - 290
        let y = visible.maxY - visible.height * 0.28 - height / 2
        panel.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
    }

    private func installKeyMonitor() {
        removeKeyMonitor()
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.panel?.isKeyWindow == true else { return event }
            return self.handleKeyEvent(event)
        }
    }

    private func removeKeyMonitor() {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
    }

    private func handleKeyEvent(_ event: NSEvent) -> NSEvent? {
        if event.keyCode == 48 {
            let reverse = event.modifierFlags.contains(.shift)
            changeMode(SpotlightHUDMode.cycled(from: model.mode, reverse: reverse))
            return nil
        }
        if event.modifierFlags.contains(.command),
           let chars = event.charactersIgnoringModifiers,
           let digit = Int(chars),
           let mode = SpotlightHUDMode.mode(forCommandDigit: digit) {
            changeMode(mode)
            return nil
        }
        if event.keyCode == 126, model.mode == .search {
            model.moveSearchSelection(-1)
            return nil
        }
        if event.keyCode == 125, model.mode == .search {
            model.moveSearchSelection(1)
            return nil
        }
        if event.keyCode == 36 {
            submit()
            return nil
        }
        if event.keyCode == 53 {
            dismiss()
            return nil
        }
        return event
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
        if mode == .search {
            scheduleSearch()
        } else {
            searchTask?.cancel()
            searchTask = nil
            model.searchResults = []
            model.selectedSearchIndex = 0
            model.isSearching = false
        }
        if let panel {
            position(panel)
        }
    }

    private func scheduleSearch() {
        searchTask?.cancel()
        let query = model.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard model.mode == .search else { return }
        guard !query.isEmpty else {
            model.searchResults = []
            model.selectedSearchIndex = 0
            model.isSearching = false
            if let panel { position(panel) }
            return
        }
        model.isSearching = true
        searchTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 220_000_000)
            guard let self, !Task.isCancelled else { return }
            await self.runSearch(query: query)
        }
    }

    private func runSearch(query: String) async {
        guard model.mode == .search else { return }
        guard model.text.trimmingCharacters(in: .whitespacesAndNewlines) == query else { return }
        do {
            let response: DesktopSearchResponse
            if let api {
                response = try await api.search(query: query, limit: 8)
            } else {
                response = DesktopSearchResponse(ok: true, query: query, results: [])
            }
            guard !Task.isCancelled, model.mode == .search else { return }
            model.searchResults = response.results
            model.selectedSearchIndex = 0
            model.isSearching = false
            model.feedback = nil
            if let panel { position(panel) }
        } catch {
            guard !Task.isCancelled else { return }
            model.isSearching = false
            model.feedbackIsError = true
            model.feedback = error.localizedDescription
        }
    }

    private func openSearchResult(_ result: DesktopSearchResult) {
        let href = result.href.trimmingCharacters(in: .whitespacesAndNewlines)
        dismiss()
        guard !href.isEmpty else { return }
        onOpenResult(href)
    }

    private func submit() {
        guard !model.isSaving else { return }
        model.isSaving = true
        model.feedback = nil
        model.feedbackIsError = false

        if model.mode == .search {
            model.isSaving = false
            if let result = model.selectedSearchResult {
                openSearchResult(result)
            }
            return
        }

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
            case .focus:
                let preset = self.model.focusPreset
                let selection = SpotlightLockInSelection(
                    subject: self.model.focusSubject,
                    kind: self.model.selectedKind,
                    mode: preset.mode,
                    plannedMin: preset.plannedMin,
                    taskId: self.model.selectedTaskId,
                    presetKey: self.model.selectedPresetKey,
                    launchUrl: self.model.selectedLaunchURL
                )
                self.onLockInStarted(selection)
                result = await self.dispatcher.startFocus(
                    subject: selection.subject,
                    kind: selection.kind,
                    mode: selection.mode,
                    plannedMin: selection.plannedMin,
                    taskId: selection.taskId,
                    isLockIn: true,
                    presetKey: selection.presetKey
                )
            case .scratch:
                result = await self.dispatcher.appendScratchpad(text: self.model.text)
            case .search:
                self.model.isSaving = false
                return
            }

            switch result {
            case .success(let status):
                if let items = status?.habits.items {
                    self.model.habits = items
                }
                if let status {
                    self.model.openMits = status.tasks.resolvedOpenMits
                    self.model.localHour = status.circadian.localHour
                }
                self.model.isSaving = false
                if self.model.mode == .focus {
                    self.dismiss()
                    return
                }
                self.model.feedback = self.model.mode == .scratch ? "Scratch saved" : "Saved"
                self.model.feedbackIsError = false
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
            case .success(let status):
                if let items = status?.habits.items {
                    self.model.habits = items
                }
                self.model.feedback = "Saved"
                self.model.feedbackIsError = false
            case .failure(let error):
                self.model.feedbackIsError = true
                self.model.feedback = error.localizedDescription
            }
        }
    }

    private func toggleHabit(habitId: String, completed: Bool) {
        guard !model.isSaving else { return }
        model.isSaving = true
        Task { [weak self] in
            guard let self else { return }
            let result = await self.dispatcher.toggleHabit(habitId: habitId, completed: completed)
            self.model.isSaving = false
            switch result {
            case .success(let status):
                if let items = status?.habits.items {
                    self.model.habits = items
                } else {
                    self.model.habits = self.model.habits.map { item in
                        item.id == habitId
                            ? DesktopStatus.HabitItem(
                                id: item.id,
                                name: item.name,
                                completed: completed,
                                timeOfDay: item.timeOfDay
                            )
                            : item
                    }
                }
                self.model.feedback = "Saved"
                self.model.feedbackIsError = false
                if let panel = self.panel {
                    self.position(panel)
                }
            case .failure(let error):
                self.model.feedbackIsError = true
                self.model.feedback = error.localizedDescription
            }
        }
    }
}
