/** The owner sees this notice after the gateway has finished importing PostgreSQL. */
export const serverMigrationCopy = {
  title: "Your server now uses SQLite",
  summary:
    "Canopy migrated your threads, bots, and settings from PostgreSQL. The gateway now saves changes in this directory.",
  directoryLabel: "Database directory",
  dockerDirectoryLabel: "Database directory inside the container",
  dockerWarning:
    "Recreating the gateway container can permanently delete your data if it holds the only copy of the database.",
  dockerMountCheck:
    "Check that Docker Compose mounts this directory from the same persistent storage as the running gateway. The Canopy installer may have configured this already. If you need to add or change the mount, follow these steps.",
  dockerSteps: [
    "Stop the gateway container without removing it. Back up the entire database directory from the stopped container.",
    "Restore the backup into a persistent volume or host directory. Update your Compose file to mount it at the database path.",
    "Verify the mount and its contents before recreating the container.",
  ],
  backup: "Back up the entire database directory. Stop the gateway before making a file copy.",
  accept: "Accept and continue",
  saveError: "Could not save your acceptance. Check your connection and try again.",
} as const;
