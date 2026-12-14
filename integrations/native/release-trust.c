// Part of the separately provisioned verifier, never from a release.
// The only mutable trust record is an installer-owned, sync'd checkpoint.
#include "installation.h"
#include "digest.h"
#define RECORD "release-trust.json"
#define LOCK ".release-verifier-lock"

int main(int argc, char **argv) {
    if (argc == 2 && (!strcmp(argv[1], "--acl") || !strcmp(argv[1], "--ancestor")))
        return safe_acl(3, !strcmp(argv[1], "--ancestor")) ? 0 : 1;
    require_ok(getuid() == 0 && geteuid() == 0 && argc >= 2);
    umask(0077);
    int root = protected_open(RUNTIME, true);
    if (argc == 2 && !strcmp(argv[1], "lock")) {
        acquire_lock(root, LOCK);
        close(root);
        return 0;
    } else if (argc == 2 && !strcmp(argv[1], "unlock")) {
        require_ok(unlinkat(root, LOCK, AT_REMOVEDIR) == 0);
    } else if (argc == 3 && (!strcmp(argv[1], "stage") || !strcmp(argv[1], "restage"))) {
        const char *name = argv[2];
        const char *allowed = "abcdefghijklmnopqrstuvwxyz0123456789_-";
        size_t n = strlen(name);
        require_ok(n > 0 && n <= 64 && strspn(name, allowed) == n && name[0] != '-' && name[0] != '_');
        int incoming = protected_open(RUNTIME "/incoming", true);
        int releases = protected_open(RUNTIME "/releases", true);
        bool moved = !strcmp(argv[1], "restage");
        struct stat source;
        if (moved) require_ok(fstatat(incoming, name, &source, AT_SYMLINK_NOFOLLOW) < 0 && errno == ENOENT);
        int fd = openat(moved ? releases : incoming, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        require_ok(fd >= 0);
        protected_object(fd, true, false);
        struct stat st;
        require_ok(fstat(fd, &st) == 0 && (st.st_mode & 07777) == 0755);
        if (!moved) {
#ifdef __APPLE__
        require_ok(renameatx_np(incoming, name, releases, name, RENAME_EXCL) == 0);
#else
        require_ok(renameat2(incoming, name, releases, name, RENAME_NOREPLACE) == 0);
#endif
        }
        sync_publication(releases);
        sync_publication(incoming);
        close(fd);
        close(incoming);
        close(releases);
    } else {
        require_ok(argc == 4 && !strcmp(argv[1], "commit"));
        bool replace = strcmp(argv[2], "-") != 0;
        if (replace) {
            int old = protected_open(RUNTIME "/" RECORD, false);
            struct stat st;
            require_ok(fstat(old, &st) == 0 && (st.st_mode & 07777) == 0600);
            check_digest(old, argv[2]);
            close(old);
        }
        char tmp[64];
        snprintf(tmp, sizeof(tmp), ".trust-%08x%08x", arc4random(), arc4random());
        int fd = openat(root, tmp, O_CREAT | O_EXCL | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0600);
        require_ok(fd >= 0);
        protected_object(fd, false, false);
        char buf[4096];
        size_t size = 0;
        ssize_t n;
        while ((n = read(STDIN_FILENO, buf, sizeof(buf))) > 0) {
            size += n;
            require_ok(size <= 65536 && write(fd, buf, (size_t)n) == n);
        }
        require_ok(!n && size && fsync(fd) == 0 && lseek(fd, 0, SEEK_SET) == 0);
        check_digest(fd, argv[3]);
        require_ok(close(fd) == 0);
        publish_at(root, tmp, RECORD, replace);
    }
    require_ok(fsync(root) == 0);
    close(root);
    return 0;
}
