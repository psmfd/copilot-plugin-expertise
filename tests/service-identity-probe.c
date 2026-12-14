// Unprivileged simulation of the real helper's account and drop checks.
// No root entry point, launchd changes or actual identity mutations.
#include <grp.h>
#include <pwd.h>
#include <unistd.h>
#include <errno.h>
#include <string.h>
static const char *fault;
static int phase;
static struct passwd account = { .pw_name="_copilotexpertise", .pw_uid=901, .pw_gid=902,
    .pw_shell="/usr/bin/false", .pw_dir="/var/empty" };
static struct group test_group = { .gr_name="_copilotexpertise", .gr_gid=902 };
static int fails(const char *name) { return strcmp(fault, name) == 0; }
static int replace_groups(int n, const gid_t *ids) {
    return phase++ == 0 && n == 1 && ids[0] == 902 && !fails("setgroups") ? 0 : -1;
}
static int change_id(unsigned id, int step, const char *name) {
    if (id) return phase++ == step && id == (step == 1 ? 902u : 901u) && !fails(name) ? 0 : -1;
    if (phase++ != (step == 2 ? 3 : 4)) return 0;
    errno = EPERM;
    return fails(step == 2 ? "restore-uid" : "restore-gid") ? 0 : -1;
}
#define getpwnam(name) (fails("missing") ? NULL : &account)
#define getpwuid(id) (&account)
#define getgrnam(name) (&test_group)
#define getgrgid(id) (&test_group)
#define setgroups replace_groups
#define setgid(id) change_id(id, 1, "setgid")
#define setuid(id) change_id(id, 2, "setuid")
#define getuid() (fails("uid") ? 0 : 901)
#define geteuid() (fails("euid") ? 0 : 901)
#define getgid() (fails("gid") ? 0 : 902)
#define getegid() (fails("egid") ? 0 : 902)
#define getgroups(count, ids) ((ids)[0] = fails("wrong-group") ? 12 : 902, fails("extra") ? 2 : 1)
#define main unused_identity_main
#include "../integrations/native/identity.c"
#undef main
int main(int argc, char **argv) {
    if (argc != 2) return 2;
    fault = argv[1];
    if (fails("shell")) account.pw_shell = "/bin/sh";
    if (fails("name")) account.pw_name = "desktop";
    if (fails("collision")) test_group.gr_gid = 903;
    check_account(901, 902);
    drop_identity(901, 902);
    return phase == 5 ? 0 : 2;
}
