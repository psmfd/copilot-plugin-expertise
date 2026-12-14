// Exercise the native rename and sync sequence using a caller-owned directory.
#include <unistd.h>
static int faults;
static int test_sync(int fd) {
    if (faults > 0) { --faults; return -1; }
    return fsync(fd);
}
#define fsync test_sync
#include "../integrations/native/installation.h"
int main(int argc, char **argv) {
    (void)protected_open;
    require_ok(getuid() != 0 && argc == 2);
    int fd = open(".", O_DIRECTORY | O_RDONLY | O_NOFOLLOW);
    struct stat st;
    require_ok(fd >= 0 && fstat(fd, &st) == 0 && st.st_uid == getuid() &&
               (st.st_mode & 07777) == 0700);
    if (!strcmp(argv[1], "uncertain")) faults = 1;
    if (!strncmp(argv[1], "lock", 4)) {
        faults = !strcmp(argv[1], "lock-cleanup") ? 2 : 1;
        acquire_lock(fd, "lock");
    } else if (!strcmp(argv[1], "withdraw")) publish_at(fd, SELECTION, SELECTION ".removing", false);
    else publish_at(fd, "staged", SELECTION, faults || !strcmp(argv[1], "replace"));
    close(fd);
    return 0;
}
