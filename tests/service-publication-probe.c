// Exercise the native rename and sync sequence using a caller-owned directory.
#include "../integrations/native/installation.h"
int main(int argc, char **argv) {
    (void)protected_open;
    require_ok(getuid() != 0 && argc == 2);
    int fd = open(".", O_DIRECTORY | O_RDONLY | O_NOFOLLOW);
    struct stat st;
    require_ok(fd >= 0 && fstat(fd, &st) == 0 && st.st_uid == getuid() &&
               (st.st_mode & 07777) == 0700);
    if (!strcmp(argv[1], "withdraw")) publish_at(fd, SELECTION, SELECTION ".removing", false);
    else publish_at(fd, "staged", SELECTION, !strcmp(argv[1], "replace"));
    close(fd);
    return 0;
}
