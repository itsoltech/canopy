#include <sqlite3ext.h>
#include <stdatomic.h>

#ifdef _WIN32
#define EXPORT __declspec(dllexport)
#else
#define EXPORT __attribute__((visibility("default")))
#endif

// Each worker loads its own private copy. The SharedArrayBuffer lives until
// after db.close(). No SQL function exposes the flag or accepts a pointer.
static _Atomic int *cancelled;

EXPORT void canopy_watch_read(_Atomic int *flag) {
    cancelled = flag;
}

static int check_cancelled(void *context) {
    return atomic_load_explicit((_Atomic int *)context, memory_order_relaxed);
}

EXPORT int sqlite3_canopy_init(sqlite3 *db, char **error, const sqlite3_api_routines *api) {
    (void)error;
    if (!cancelled) return SQLITE_MISUSE;
    api->progress_handler(db, 1000, check_cancelled, cancelled);
    return SQLITE_OK;
}
