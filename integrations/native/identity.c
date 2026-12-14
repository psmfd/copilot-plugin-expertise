// Only launchd starts this non-setuid executable. Never load application
// code or parse the service's JSON while privileged.
#if !defined(__APPLE__) || !defined(__arm64__)
#error macOS ARM64 only
#endif
#include "digest.h"
#include <arpa/inet.h>
#include <grp.h>
#include <pwd.h>
#include <sys/resource.h>

#if defined(_DARWIN_C_SOURCE) || defined(_DARWIN_UNLIMITED_GETGROUPS)
#error Require the standard getgroups interface
#endif
#define ACCOUNT "_copilotexpertise"
#define RUNTIME "/Library/Application Support/Copilot Expertise/runtime/"

static void check_account(uid_t uid, gid_t gid) {
    struct passwd *user = getpwnam(ACCOUNT);
    require_ok(user && user->pw_uid == uid && user->pw_gid == gid &&
               !strcmp(user->pw_shell, "/usr/bin/false") &&
               !strcmp(user->pw_dir, "/var/empty"));
    user = getpwuid(uid);
    require_ok(user && !strcmp(user->pw_name, ACCOUNT));
    struct group *group = getgrnam(ACCOUNT);
    require_ok(group && group->gr_gid == gid);
    group = getgrgid(gid);
    require_ok(group && !strcmp(group->gr_name, ACCOUNT));
}

static void drop_identity(uid_t uid, gid_t gid) {
    require_ok(setgroups(1, &gid) == 0 && setgid(gid) == 0 && setuid(uid) == 0);
    require_ok(setuid(0) == -1 && errno == EPERM);
    require_ok(setgid(0) == -1 && errno == EPERM);
    require_ok(getuid() == uid && geteuid() == uid && getgid() == gid && getegid() == gid);
    gid_t groups[32];
    require_ok(getgroups(32, groups) == 1 && groups[0] == gid);
}

int main(int argc, char **argv) {
    (void)argv;
    require_ok(argc == 1 && getuid() == 0 && geteuid() == 0 && chdir("/") == 0);
    umask(0077);
    struct rlimit limit = {0, 0};
    require_ok(setrlimit(RLIMIT_CORE, &limit) == 0);
    int maxfd = getdtablesize();
    require_ok(maxfd > 3);
    for (int i = 3; i < maxfd; ++i) close(i);

    // Two network-order uint32 IDs and the launcher's SHA-256 in ASCII.
    int fd = protected_open(RUNTIME "identity.binding", false);
    struct stat st;
    uint32_t ids[2];
    char digest[65] = {0};
    require_ok(fstat(fd, &st) == 0 && (st.st_mode & 07777) == 0444 && st.st_size == 72 &&
               read(fd, ids, sizeof(ids)) == sizeof(ids) && read(fd, digest, 64) == 64);
    close(fd);
    uid_t uid = ntohl(ids[0]);
    gid_t gid = ntohl(ids[1]);
    require_ok(uid && uid != (uid_t)-1 && gid && gid != (gid_t)-1);
    check_account(uid, gid);
    drop_identity(uid, gid);

    fd = protected_open(RUNTIME "launcher", false);
    require_ok(fstat(fd, &st) == 0 && (st.st_mode & 07777) == 0555);
    check_digest(fd, digest);
    close(fd);
    char *env[] = {"LC_ALL=C", NULL};
    execle(RUNTIME "launcher", RUNTIME "launcher", (char *)NULL, env);
    require_ok(false);
    return 1;
}
