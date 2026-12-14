// Trusted installer only. Operate relative to protected directory handles.
// Arguments: fixed member, previous digest or "-", replacement digest or "-".
// Replacement bytes arrive over stdin. No user-selected filesystem paths.
#include "installation.h"
#include "digest.h"

static void verify(int fd, mode_t mode, const char *pin) {
    struct stat st;
    protected_object(fd, false, false);
    require_ok(fd >= 0 && fstat(fd, &st) == 0 && (st.st_mode & 07777) == mode &&
               st.st_size > 0 && st.st_size <= 4194304 && lseek(fd, 0, SEEK_SET) == 0);
    check_digest(fd, pin);
}

int main(int argc, char **argv) {
    require_ok(argc == 4 && getuid() == 0 && geteuid() == 0);
    umask(0077);
    const char *name = argv[1];
    bool definition = !strcmp(name, UNIT);
    bool selection = !strcmp(name, SELECTION);
    bool removal = !strcmp(name, SELECTION ".removing");
    bool record = !strcmp(name, SELECTION ".upgrade") || removal ||
                  !strcmp(name, "account.group") || !strcmp(name, "account.intent") || !strcmp(name, "account.json") || !strcmp(name, "registered.json");
    bool executable = !strcmp(name, "launcher");
    bool binding = false;
#ifdef __APPLE__
    executable = executable || !strcmp(name, "identity");
    binding = !strcmp(name, "identity.binding");
#endif
    require_ok(definition || executable || binding || selection || record);
    mode_t mode = executable ? 0555 : record && !removal ? 0600 : 0444;
    int parent = protected_open(definition ? SUPERVISOR : (selection || record) ? CONFIG : RUNTIME, true);
    bool exists = strcmp(argv[2], "-") != 0;
    if (exists) {
        int old = openat(parent, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
        verify(old, mode, argv[2]);
        close(old);
    }
    if (selection && !strcmp(argv[3], "withdraw")) {
        require_ok(exists);
        publish_at(parent, name, SELECTION ".removing", false);
    } else if (!strcmp(argv[3], "-")) {
        require_ok(exists && unlinkat(parent, name, 0) == 0 && fsync(parent) == 0);
    } else {
        require_ok(!removal && (!record || !exists));
        char tmp[64];
        snprintf(tmp, sizeof(tmp), ".bootstrap-%08x%08x", arc4random(), arc4random());
        int fd = openat(parent, tmp, O_CREAT | O_EXCL | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0600);
        require_ok(fd >= 0);
        protected_object(fd, false, false);
        unsigned char bytes[16384];
        ssize_t n;
        size_t size = 0;
        while ((n = read(STDIN_FILENO, bytes, sizeof(bytes))) > 0) {
            size += n;
            require_ok(size <= 4194304 && write(fd, bytes, n) == n);
        }
        require_ok(n == 0 && fchmod(fd, mode) == 0 && fsync(fd) == 0);
        verify(fd, mode, argv[3]);
        require_ok(close(fd) == 0);
        publish_at(parent, tmp, name, exists);
    }
    close(parent);
}
