import { migrateAllHospitals } from './migrator.js';
import { tenantManager } from './tenant-manager.js';

migrateAllHospitals()
  .then((report) => {
    console.log('Migrations applied across registry and all hospital DBs:', JSON.stringify(report, null, 2));
    return tenantManager.closeAll();
  })
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
