// Fixed paths only. The externally authenticated operator distribution owns
// this binary, its Node executable and the offline worker module graph.
#include "installation.h"
#include <grp.h>
#include <pwd.h>
#include <stdint.h>
#include <sys/resource.h>
#if defined(__APPLE__) && (defined(_DARWIN_C_SOURCE) || defined(_DARWIN_UNLIMITED_GETGROUPS))
#error Require the standard getgroups interface
#endif
#define OPERATOR RUNTIME "/releases/" OPERATOR_GENERATION "/operator"
#define NODE OPERATOR "/bin/node"
#define WORKER OPERATOR "/scripts/service-state-worker.mjs"

static unsigned number(const char *s) {
    char *end;
    errno = 0;
    unsigned long n = strtoul(s, &end, 10);
    require_ok(!errno && !*end && n > 0 && n < UINT32_MAX && strspn(s, "0123456789") == strlen(s));
    return (unsigned)n;
}

// Require four independent negative results before provisioning. Reject
// partial records and reverse mappings to a different principal.
enum identity { FREE, GROUP_ONLY, PRESENT };
static enum identity lookup(uid_t uid, gid_t gid) {
    errno = 0;
    struct passwd *user = getpwnam(ACCOUNT);
    bool found = user != NULL;
    if (found) {
        require_ok(user->pw_uid == uid && user->pw_gid == gid &&
                   !strcmp(user->pw_shell, SHELL) && !strcmp(user->pw_dir, HOME_DIR));
    } else require_ok(errno == 0);
    errno = 0;
    user = getpwuid(uid);
    require_ok(found ? user && !strcmp(user->pw_name, ACCOUNT) : !user && !errno);
    errno = 0;
    struct group *group = getgrnam(ACCOUNT);
    bool grouped = group != NULL;
    require_ok(grouped ? group->gr_gid == gid && (!group->gr_mem || !group->gr_mem[0])
                       : !found && !errno);
    errno = 0;
    group = getgrgid(gid);
    require_ok(grouped ? group && !strcmp(group->gr_name, ACCOUNT) : !group && !errno);
#ifdef __linux__
    if (found) {
        gid_t groups[2];
        int n = 2;
        require_ok(getgrouplist(ACCOUNT, gid, groups, &n) == 1 && n == 1 && groups[0] == gid);
    }
#endif
    return found ? PRESENT : grouped ? GROUP_ONLY : FREE;
}

static void directory(const char *root, const char *name) {
    int parent = protected_open(root, true);
    require_ok(mkdirat(parent, name, 0755) == 0 || errno == EEXIST);
    int fd = openat(parent, name, O_DIRECTORY | O_RDONLY | O_NOFOLLOW);
    protected_object(fd, true, false);
    require_ok(fsync(parent) == 0);
    close(fd);
    close(parent);
}

static void state(uid_t uid, gid_t gid, char **args) {
    const char *op = args[1];
    require_ok(!strcmp(op, "ready") || !strcmp(op, "inspect") || !strcmp(op, "inspect-removal") || !strcmp(op, "initialize") || !strcmp(op, "migrate"));
    require_ok(lookup(uid, gid) == PRESENT);
    close(protected_open(NODE, false));
    close(protected_open(WORKER, false));
    if (!strcmp(op, "initialize")) {
#ifdef __APPLE__
        int parent = protected_open(BASE, true);
        const char *name = "state";
#else
        int parent = protected_open("/var/lib", true);
        const char *name = "copilot-expertise";
#endif
        require_ok(mkdirat(parent, name, 0700) == 0);
        int fd = openat(parent, name, O_DIRECTORY | O_RDONLY | O_NOFOLLOW);
        protected_object(fd, true, false);
        require_ok(fd >= 0 && fchown(fd, uid, gid) == 0 && fsync(fd) == 0 && fsync(parent) == 0);
        close(fd);
        close(parent);
    }
    umask(0077);
    struct rlimit limit = {0, 0};
    require_ok(setrlimit(RLIMIT_CORE, &limit) == 0);
    require_ok(setgroups(1, &gid) == 0 && setgid(gid) == 0 && setuid(uid) == 0);
    require_ok(setuid(0) == -1 && errno == EPERM && setgid(0) == -1 && errno == EPERM);
    gid_t groups[2];
    require_ok(getgroups(2, groups) == 1 && groups[0] == gid &&
               getuid() == uid && geteuid() == uid && getgid() == gid && getegid() == gid);
    int maxfd = getdtablesize();
    require_ok(maxfd > 3);
    for (int i = 3; i < maxfd; ++i) close(i);
    char *env[] = {"LC_ALL=C", NULL};
    execle(NODE, NODE, WORKER, op, args[2], args[3], args[4], (char *)NULL, env);
    require_ok(false);
}

int main(int argc, char **argv) {
    if (argc == 2 && (!strcmp(argv[1], "--acl") || !strcmp(argv[1], "--ancestor")))
        return safe_acl(3, !strcmp(argv[1], "--ancestor")) ? 0 : 1;
    require_ok(getuid() == 0 && geteuid() == 0 && argc >= 2 && chdir("/") == 0);
    umask(0022);
    if (argc == 2 && !strcmp(argv[1], "prepare")) {
#ifdef __APPLE__
        directory(BASE, "config");
#else
        directory("/etc", "copilot-expertise");
#endif
        directory(RUNTIME, "generations");
    } else if (argc == 2 && (!strcmp(argv[1], "lock") || !strcmp(argv[1], "unlock"))) {
        int parent = protected_open(RUNTIME, true);
        const char *name = ".admin-lock";
        if (!strcmp(argv[1], "lock")) acquire_lock(parent, name);
        else require_ok(unlinkat(parent, name, AT_REMOVEDIR) == 0 && fsync(parent) == 0);
        close(parent);
    } else if (argc == 4 && !strcmp(argv[1], "lookup")) {
        enum identity status = lookup(number(argv[2]), number(argv[3]));
        puts(status == PRESENT ? "present" : status == GROUP_ONLY ? "group" : "free");
    } else {
        require_ok(argc == 5);
        state(number(argv[2]), number(argv[3]), argv);
    }
}
