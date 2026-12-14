#ifndef EXPERTISE_DIGEST_H
#define EXPERTISE_DIGEST_H
#include "protected.h"
#include <sys/wait.h>
#ifdef __APPLE__
#include <CommonCrypto/CommonDigest.h>
#endif

static void check_digest(int fd, const char *expected) {
    char hex[65];
#ifdef __APPLE__
    CC_SHA256_CTX ctx;
    unsigned char buf[65536], digest[32];
    require_ok(CC_SHA256_Init(&ctx) == 1);
    ssize_t count;
    while ((count = read(fd, buf, sizeof(buf))) > 0)
        require_ok(CC_SHA256_Update(&ctx, buf, (CC_LONG)count) == 1);
    require_ok(count == 0 && CC_SHA256_Final(digest, &ctx) == 1);
    for (int i = 0; i < 32; i++) snprintf(hex + i * 2, 3, "%02x", digest[i]);
#else
    int ends[2], status;
    require_ok(pipe(ends) == 0);
    pid_t pid = fork();
    require_ok(pid >= 0);
    if (pid == 0) {
        if (dup2(fd, STDIN_FILENO) < 0 || dup2(ends[1], STDOUT_FILENO) < 0) _exit(1);
        close(ends[0]);
        close(ends[1]);
        char *env[] = {"LC_ALL=C", NULL};
        execle("/usr/bin/sha256sum", "sha256sum", (char *)NULL, env);
        _exit(1);
    }
    close(ends[1]);
    ssize_t n = read(ends[0], hex, 64);
    require_ok(waitpid(pid, &status, 0) == pid && WIFEXITED(status) && WEXITSTATUS(status) == 0);
    close(ends[0]);
    require_ok(n == 64);
    hex[64] = 0;
#endif
    require_ok(strcmp(hex, expected) == 0);
}

#endif
