#include <sqlite3ext.h>
#include <stdatomic.h>

#ifdef _WIN32
#define EXPORT __declspec(dllexport)
#else
#define EXPORT __attribute__((visibility("default")))
#endif

static int check_cancelled(void *context) {
    return atomic_load_explicit((_Atomic int *)context, memory_order_relaxed);
}

// The private worker connection supplies its own flag only during loadExtension.
// The extension has no mutable globals, even when several clients load the same DLL.
EXPORT int sqlite3_canopy_init(sqlite3 *db, char **error, const sqlite3_api_routines *api) {
    (void)error;
    sqlite3_stmt *stmt = 0;
    int rc = api->prepare_v2(db, "SELECT canopy_initial_read_flag()", -1, &stmt, 0);
    if (rc != SQLITE_OK) return rc;
    void *flag = 0;
    if (api->step(stmt) == SQLITE_ROW && api->column_type(stmt, 0) == SQLITE_INTEGER)
        flag = (void *)api->column_int64(stmt, 0);
    rc = api->finalize(stmt);
    if (rc != SQLITE_OK) return rc;
    if (!flag) return SQLITE_MISUSE;
    api->progress_handler(db, 1000, check_cancelled, flag);
    return SQLITE_OK;
}
