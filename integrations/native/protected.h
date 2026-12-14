#ifndef EXPERTISE_PROTECTED_H
#define EXPERTISE_PROTECTED_H
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#ifdef __APPLE__
#include <sys/acl.h>
#else
#include <sys/xattr.h>
#endif

static void require_ok(bool ok) {
    if (!ok) {
        fputs("Protected service operation refused.\n", stderr);
        exit(1);
    }
}

static bool safe_acl(int fd, bool ancestor) {
#ifdef __APPLE__
    acl_t acl = acl_get_fd(fd);
    if (!acl) return errno == ENOENT;
    acl_entry_t entry;
    int which = ACL_FIRST_ENTRY;
    bool safe = true;
    const acl_permset_mask_t read_only = ACL_READ_DATA | ACL_EXECUTE |
        ACL_READ_ATTRIBUTES | ACL_READ_EXTATTRIBUTES | ACL_READ_SECURITY | ACL_SYNCHRONIZE;
    for (;;) {
        errno = 0;
        if (acl_get_entry(acl, which, &entry) != 0) {
            safe = errno == EINVAL;
            break;
        }
        which = ACL_NEXT_ENTRY;
        acl_tag_t tag;
        acl_permset_mask_t mask;
        if (!ancestor || acl_get_tag_type(entry, &tag) != 0 ||
            (tag != ACL_EXTENDED_ALLOW && tag != ACL_EXTENDED_DENY) ||
            (tag == ACL_EXTENDED_ALLOW &&
             (acl_get_permset_mask_np(entry, &mask) != 0 || (mask & ~read_only)))) {
            safe = false;
            break;
        }
    }
    acl_free(acl);
    return safe;
#else
    (void)ancestor;
    return fgetxattr(fd, "system.posix_acl_access", NULL, 0) < 0 && errno == ENODATA &&
           fgetxattr(fd, "system.posix_acl_default", NULL, 0) < 0 && errno == ENODATA;
#endif
}

static void protected_object(int fd, bool directory, bool ancestor) {
    struct stat st;
    require_ok(fd >= 0 && fstat(fd, &st) == 0 && st.st_uid == 0 &&
               !(st.st_mode & 07022) && safe_acl(fd, ancestor));
    require_ok(directory ? S_ISDIR(st.st_mode) && (st.st_mode & 0100)
                         : S_ISREG(st.st_mode) && st.st_nlink == 1);
}

// Only absolute, build-generated paths enter this routine. Hold the parent
// descriptor across each lookup and reject aliases at every component.
static int protected_open(const char *path, bool directory) {
    require_ok(path[0] == '/' && !strstr(path, "//") && path[strlen(path)-1] != '/');
    char *copy = strdup(path + 1);
    require_ok(copy != NULL);
    int parent = open("/", O_DIRECTORY | O_RDONLY | O_CLOEXEC);
    require_ok(parent >= 0);
    protected_object(parent, true, true);
    char *cursor = copy;
    while (cursor) {
        char *name = strsep(&cursor, "/");
        require_ok(name[0] && strcmp(name, ".") && strcmp(name, ".."));
        bool dir = cursor != NULL || directory;
        int next = openat(parent, name, O_RDONLY | O_CLOEXEC | O_NONBLOCK |
                          O_NOFOLLOW | (dir ? O_DIRECTORY : 0));
        require_ok(next >= 0);
        protected_object(next, dir, cursor != NULL);
        close(parent);
        parent = next;
    }
    free(copy);
    return parent;
}
#endif
