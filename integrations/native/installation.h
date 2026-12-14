#ifndef EXPERTISE_INSTALLATION_H
#define EXPERTISE_INSTALLATION_H
#include "protected.h"
#if defined(__APPLE__) && defined(__arm64__)
#define BASE "/Library/Application Support/Copilot Expertise"
#define RUNTIME BASE "/runtime"
#define CONFIG BASE "/config"
#define STATE BASE "/state"
#define ACCOUNT "_copilotexpertise"
#define SHELL "/usr/bin/false"
#define HOME_DIR "/var/empty"
#define UNIT "io.github.psmfd.copilot-expertise.plist"
#define SUPERVISOR "/Library/LaunchDaemons"
#elif defined(__linux__) && (defined(__aarch64__) || defined(__x86_64__))
#define RUNTIME "/usr/local/lib/copilot-expertise"
#define CONFIG "/etc/copilot-expertise"
#define STATE "/var/lib/copilot-expertise"
#define ACCOUNT "copilot-expertise"
#define SHELL "/usr/sbin/nologin"
#define HOME_DIR "/nonexistent"
#define UNIT "copilot-expertise.service"
#define SUPERVISOR "/etc/systemd/system"
#else
#error Unsupported service target
#endif
#define SELECTION "service-config.json"

static inline void publish_at(int parent, const char *temp, const char *name, bool replace) {
    if (replace) require_ok(renameat(parent, temp, parent, name) == 0);
#ifdef __APPLE__
    else require_ok(renameatx_np(parent, temp, parent, name, RENAME_EXCL) == 0);
#else
    else require_ok(renameat2(parent, temp, parent, name, RENAME_NOREPLACE) == 0);
#endif
    require_ok(fsync(parent) == 0);
}
#endif
