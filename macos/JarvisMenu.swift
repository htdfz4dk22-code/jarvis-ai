import Cocoa

/// Bouton JARVIS dans la barre des menus de macOS.
/// Même police et même rendu que les menus File / Edit / View du système.
final class JarvisMenu: NSObject {
    var item: NSStatusItem!
    var statusLine: NSMenuItem!
    let projectDir: String

    override init() {
        projectDir = ProcessInfo.processInfo.environment["JARVIS_HOME"]
            ?? NSString(string: "~/Projects/jarvis-ai").expandingTildeInPath
        super.init()
    }

    func start() {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            button.title = "JARVIS"
        }

        let menu = NSMenu()

        add(menu, "Ouvrir JARVIS", #selector(openJarvis), "o")
        menu.addItem(NSMenuItem.separator())

        statusLine = NSMenuItem(title: "Serveur : …", action: nil, keyEquivalent: "")
        statusLine.isEnabled = false
        menu.addItem(statusLine)

        add(menu, "Démarrer le serveur", #selector(startServer), "s")
        add(menu, "Redémarrer le serveur", #selector(restartServer), "r")
        add(menu, "Arrêter le serveur", #selector(stopServer), "")
        menu.addItem(NSMenuItem.separator())

        add(menu, "Dossier du projet", #selector(openProject), "")
        add(menu, "Journal du serveur", #selector(openLog), "")
        menu.addItem(NSMenuItem.separator())

        add(menu, "Quitter JARVIS", #selector(quit), "q")

        item.menu = menu
        refreshStatus()

        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            self?.refreshStatus()
        }
    }

    private func add(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String) {
        let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
        entry.target = self
        menu.addItem(entry)
    }

    // MARK: - actions

    @objc func openJarvis() {
        shell("open http://localhost:7788")
    }

    @objc func startServer() {
        shell("cd \"\(projectDir)\" && nohup node server/index.js > /tmp/jarvis.log 2>&1 & disown")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.refreshStatus() }
    }

    @objc func restartServer() {
        shell("pkill -f 'node server/index.js'; sleep 0.6; cd \"\(projectDir)\" && nohup node server/index.js > /tmp/jarvis.log 2>&1 & disown")
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.refreshStatus() }
    }

    @objc func stopServer() {
        shell("pkill -f 'node server/index.js'")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.refreshStatus() }
    }

    @objc func openProject() {
        shell("open \"\(projectDir)\"")
    }

    @objc func openLog() {
        shell("open -a Console /tmp/jarvis.log")
    }

    @objc func quit() {
        NSApp.terminate(nil)
    }

    // MARK: - outils

    @objc private func shell(_ command: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/bash")
        process.arguments = ["-lc", command]
        try? process.run()
    }

    private func serverIsUp() -> Bool {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
        process.arguments = ["-s", "-m", "1", "-o", "/dev/null", "-w", "%{http_code}", "http://localhost:7788/api/health"]
        let pipe = Pipe()
        process.standardOutput = pipe
        try? process.run()
        process.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        return String(data: data, encoding: .utf8) == "200"
    }

    private func refreshStatus() {
        DispatchQueue.global(qos: .utility).async {
            let up = self.serverIsUp()
            DispatchQueue.main.async {
                self.statusLine.title = up ? "Serveur : en marche" : "Serveur : arrêté"
            }
        }
    }
}

// MARK: - démarrage

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let delegate = JarvisMenu()
delegate.start()

app.run()
