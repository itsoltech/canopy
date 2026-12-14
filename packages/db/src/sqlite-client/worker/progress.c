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

// One offline v22 migration, on the connection holding BEGIN IMMEDIATE. No
// SQL-callable function or relaxed connection setting survives this entry point.
EXPORT int sqlite3_canopy_v22_init(sqlite3 *db, char **error, const sqlite3_api_routines *api) {
    if (api->get_autocommit(db)) return SQLITE_MISUSE;
    int defensive = 0;
    int rc = api->db_config(db, SQLITE_DBCONFIG_DEFENSIVE, -1, &defensive);
    if (rc != SQLITE_OK) return rc;
    rc = api->db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 0, (int *)0);
    if (rc != SQLITE_OK) return rc;

    rc = api->exec(db,
        "PRAGMA writable_schema=ON;"
        "UPDATE main.sqlite_schema AS s SET sql=m.target FROM temp.canopy_v22 AS m "
        "WHERE s.type='table' AND s.name=m.name AND s.sql=m.source "
        "AND s.name IN ('thread_events','thread_replication_content','thread_replication_journal')",
        0, 0, error);
    if (rc == SQLITE_OK && api->changes(db) != 3) rc = SQLITE_SCHEMA;
    int reset = api->exec(db, "PRAGMA writable_schema=RESET", 0, 0, 0);
    int restore = api->db_config(db, SQLITE_DBCONFIG_DEFENSIVE, defensive, (int *)0);
    if (rc != SQLITE_OK) return rc;
    return reset == SQLITE_OK ? restore : reset;
}
