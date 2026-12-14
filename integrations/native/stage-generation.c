// Receives the ordered payload on stdin from the trusted installer. The
// pinned release header is compiled in. No caller-selected destination.
#include "digest.h"
#include "release.h"

static void publish(int parent, const char *temp, const char *name) {
#ifdef __APPLE__
    require_ok(renameatx_np(parent, temp, parent, name, RENAME_EXCL) == 0);
#else
    require_ok(renameat2(parent, temp, parent, name, RENAME_NOREPLACE) == 0);
#endif
    require_ok(fsync(parent) == 0);
}

static void stage_file(int root, const char *path, off_t length,
                       mode_t mode, const char *digest) {
    const size_t prefix = strlen(GENERATION_PATH);
    require_ok(!strncmp(path, GENERATION_PATH, prefix) && path[prefix] == '/');
    char *copy = strdup(path + prefix + 1);
    require_ok(copy != NULL);
    char *cursor = copy;
    int parent = dup(root);
    require_ok(parent >= 0);
    for (;;) {
        char *name = strsep(&cursor, "/");
        require_ok(name[0] && strcmp(name, ".") && strcmp(name, ".."));
        if (cursor) {
            require_ok(mkdirat(parent, name, 0755) == 0 || errno == EEXIST);
            int next = openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
            require_ok(next >= 0);
            protected_object(next, true, false);
            close(parent);
            parent = next;
            continue;
        }
        int fd = openat(parent, name, O_CREAT | O_EXCL | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0600);
        require_ok(fd >= 0);
        protected_object(fd, false, false);
        unsigned char data[65536];
        while (length > 0) {
            size_t size = length < (off_t)sizeof(data) ? (size_t)length : sizeof(data);
            ssize_t n = read(STDIN_FILENO, data, size);
            require_ok(n > 0 && write(fd, data, (size_t)n) == n);
            length -= n;
        }
        require_ok(lseek(fd, 0, SEEK_SET) == 0);
        check_digest(fd, digest);
        require_ok(fchmod(fd, mode) == 0 && fsync(fd) == 0);
        protected_object(fd, false, false);
        close(fd);
        require_ok(fsync(parent) == 0);
        break;
    }
    close(parent);
    free(copy);
}

// Retire only the release compiled into this tool. The operator verifies
// the exact tree and selection under lock before requesting retirement.
static void retire(void) {
    int parent = protected_open(GENERATIONS_PATH, true);
    const char *retiring = ".retiring-" GENERATION_NAME;
    struct stat st;
    if (fstatat(parent, GENERATION_NAME, &st, AT_SYMLINK_NOFOLLOW) == 0) {
        for (size_t i = 0; i < sizeof(pins)/sizeof(pins[0]); ++i) {
            int fd = protected_open(pins[i].path, false);
            check_digest(fd, pins[i].sha256);
            close(fd);
        }
        publish(parent, GENERATION_NAME, retiring);
    } else require_ok(errno == ENOENT);
    int root = protected_open(GENERATIONS_PATH "/.retiring-" GENERATION_NAME, true);
    require_ok(fsync(parent) == 0);
    // Only remove surviving pinned members. Never recurse over arbitrary names.
    for (size_t i = 0; i < sizeof(pins)/sizeof(pins[0]); ++i) {
        const char *path = pins[i].path;
        size_t n = strlen(GENERATION_PATH);
        require_ok(!strncmp(path, GENERATION_PATH, n) && path[n] == '/');
        const char *member = path + n + 1;
        char absolute[4096];
        int len = snprintf(absolute, sizeof(absolute), "%s/%s/%s", GENERATIONS_PATH, retiring, member);
        require_ok(len > 0 && (size_t)len < sizeof(absolute));
        if (fstatat(root, member, &st, AT_SYMLINK_NOFOLLOW) < 0) {
            require_ok(errno == ENOENT);
            continue;
        }
        int fd = protected_open(absolute, false);
        check_digest(fd, pins[i].sha256);
        close(fd);
        require_ok(unlinkat(root, member, 0) == 0);
    }
    const char *dirs[] = {"application/extensions/expertise", "application/extensions",
                          "application/service", "application", "bin"};
    for (size_t i = 0; i < sizeof(dirs)/sizeof(dirs[0]); ++i) {
        if (fstatat(root, dirs[i], &st, AT_SYMLINK_NOFOLLOW) < 0) {
            require_ok(errno == ENOENT);
            continue;
        }
        char absolute[4096];
        int len = snprintf(absolute, sizeof(absolute), "%s/%s/%s", GENERATIONS_PATH, retiring, dirs[i]);
        require_ok(len > 0 && (size_t)len < sizeof(absolute));
        close(protected_open(absolute, true));
        require_ok(unlinkat(root, dirs[i], AT_REMOVEDIR) == 0);
    }
    require_ok(fsync(root) == 0 && unlinkat(parent, retiring, AT_REMOVEDIR) == 0 &&
               fsync(parent) == 0);
    close(root);
    close(parent);
}

int main(int argc, char **argv) {
    require_ok(getuid() == 0 && geteuid() == 0);
    if (argc == 3 && !strcmp(argv[1], "--retire")) {
        require_ok(!strcmp(argv[2], GENERATION_NAME));
        retire();
        return 0;
    }
    require_ok(argc == 1);
    umask(0022);
    int parent = protected_open(GENERATIONS_PATH, true);
    char temp[112];
    snprintf(temp, sizeof(temp), ".incoming-%s-%08x%08x", GENERATION_NAME, arc4random(), arc4random());
    require_ok(mkdirat(parent, temp, 0700) == 0);
    int root = openat(parent, temp, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    require_ok(root >= 0);
    protected_object(root, true, false);
    for (size_t i = 0; i < sizeof(pins)/sizeof(pins[0]); i++)
        stage_file(root, pins[i].path, pins[i].size, pins[i].mode, pins[i].sha256);
    char byte;
    require_ok(read(STDIN_FILENO, &byte, 1) == 0);
    require_ok(fchmod(root, 0755) == 0 && fsync(root) == 0);
    publish(parent, temp, GENERATION_NAME);
    close(root);
    close(parent);
    return 0;
}
