// Build with release.h produced by scripts/service-launcher.mjs.
#include "protected.h"
#if defined(__APPLE__) && (defined(_DARWIN_C_SOURCE) || defined(_DARWIN_UNLIMITED_GETGROUPS))
#error Require the standard getgroups interface
#endif
#include "release.h"
#include <grp.h>
#include <pwd.h>
#include <sys/resource.h>
#include "digest.h"

static void check_platform(void) {
#if defined(__APPLE__) && defined(__arm64__)
    require_ok(!strcmp(SERVICE_PLATFORM, "macos-arm64"));
#elif defined(__linux__) && (defined(__x86_64__) || defined(__aarch64__))
#ifdef __x86_64__
    require_ok(!strcmp(SERVICE_PLATFORM, "debian13-x64"));
#else
    require_ok(!strcmp(SERVICE_PLATFORM, "debian13-arm64"));
#endif
    FILE *os = fdopen(protected_open("/usr/lib/os-release", false), "r");
    require_ok(os != NULL);
    char line[512];
    bool debian = false, trixie = false;
    while (fgets(line, sizeof(line), os)) {
        if (!strcmp(line, "ID=debian\n") || !strcmp(line, "ID=\"debian\"\n")) debian = true;
        if (!strcmp(line, "VERSION_ID=13\n") || !strcmp(line, "VERSION_ID=\"13\"\n")) trixie = true;
    }
    require_ok(!ferror(os) && debian && trixie);
    fclose(os);
#else
    require_ok(false);
#endif
}

static void check_identity(void) {
    struct passwd *user = getpwnam(SERVICE_ACCOUNT);
    require_ok(user && user->pw_uid != 0 && user->pw_gid != 0 &&
        getuid() == user->pw_uid && geteuid() == user->pw_uid &&
        getgid() == user->pw_gid && getegid() == user->pw_gid &&
        (!strcmp(user->pw_shell, "/usr/bin/false") || !strcmp(user->pw_shell, "/usr/sbin/nologin")));
    struct group *group = getgrnam(SERVICE_ACCOUNT);
    require_ok(group && group->gr_gid == getgid());
    gid_t groups[128];
    int n = getgroups(128, groups);
    require_ok(n >= 0);
    for (int i = 0; i < n; ++i) require_ok(groups[i] == getgid());
}

int main(int argc, char **argv) {
    if (argc == 2 && (!strcmp(argv[1], "--acl") || !strcmp(argv[1], "--ancestor")))
        return safe_acl(3, !strcmp(argv[1], "--ancestor")) ? 0 : 1;
    require_ok(argc == 1 && chdir("/") == 0);
    umask(0077);
    struct rlimit limit = {0, 0};
    require_ok(setrlimit(RLIMIT_CORE, &limit) == 0);
    check_platform();
    check_identity();
    close(protected_open(LAUNCHER_PATH, false));
    for (size_t i = 0; i < sizeof(pins)/sizeof(pins[0]); i++) {
        int fd = protected_open(pins[i].path, false);
        struct stat st;
        require_ok(fstat(fd, &st) == 0 && st.st_size == pins[i].size &&
                   (st.st_mode & 07777) == pins[i].mode);
        check_digest(fd, pins[i].sha256);
        close(fd);
    }
#ifdef __APPLE__
    int maxfd = getdtablesize();
    require_ok(maxfd > 3);
    for (int fd = 3; fd < maxfd; ++fd) close(fd);
#else
    closefrom(3);
#endif
    char *env[] = {"LC_ALL=C", NULL};
    execle(NODE_PATHNAME, NODE_PATHNAME, "--input-type=module", "--eval", BOOTSTRAP, (char *)NULL, env);
    require_ok(false);
}
