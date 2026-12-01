
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

// Three isolated PostgreSQL connection pools.
// Never expose these credentials to the frontend.
export const pool = new Pool(config.pg);
export const authPool = new Pool(config.authPg);
export const adminPool = new Pool(config.adminPg);

/**
 * Verify all three database connections and their PostgreSQL roles.
 */
export async function testConnection() {
  const pools = [
    {
      name: 'public',
      pool: pool,
      configuredUser: config.pg.user,
    },
    {
      name: 'auth',
      pool: authPool,
      configuredUser: config.authPg.user,
    },
    {
      name: 'admin',
      pool: adminPool,
      configuredUser: config.adminPg.user,
    },
  ];
  async function diagnoseUserProfilesPermissions() {
  const connections = [
    { name: 'PUBLIC', db: pool },
    { name: 'AUTH', db: authPool },
    { name: 'ADMIN', db: adminPool },
  ];

  for (const connection of connections) {
    try {
      const { rows } = await connection.db.query(`
        SELECT
          current_user,
          current_database(),
          has_table_privilege(
            current_user,
            'public.user_profiles',
            'SELECT'
          ) AS can_select,
          has_table_privilege(
            current_user,
            'public.user_profiles',
            'INSERT'
          ) AS can_insert,
          has_table_privilege(
            current_user,
            'public.user_profiles',
            'UPDATE'
          ) AS can_update
      `);

      console.log(
        `[${connection.name}] user_profiles permissions:`,
        rows[0]
      );
    } catch (error) {
      console.error(`[${connection.name}]`, error.message);
    }
  }
 }
 diagnoseUserProfilesPermissions().catch(console.error);

  const checks = await Promise.all(
    pools.map(async ({ name, pool: connectionPool, configuredUser }) => {
      const result = await connectionPool.query(`
        SELECT
          current_database() AS database,
          current_user AS user,
          inet_server_addr()::text AS server_address,
          inet_server_port() AS server_port
      `);

      const connection = result.rows[0];

      // Supabase pooler usernames use role.project_ref format.
      const expectedRole = String(configuredUser).split('.')[0];

      if (connection.user !== expectedRole) {
        throw new Error(
          `The ${name} database pool connected as "${connection.user}"; expected role "${expectedRole}".`
        );
      }

      return {
        name,
        ...connection,
      };
    })
  );

  console.log('\n[DATABASE CONNECTION DETAILS]');
  console.table(checks);

  // All pools must connect to the same database.
  const databaseNames = [
    ...new Set(checks.map((item) => item.database)),
  ];

  if (databaseNames.length !== 1) {
    throw new Error(
      'The runtime database pools are connected to different databases.'
    );
  }

  return {
    database: databaseNames[0],
    publicUser: checks.find((item) => item.name === 'public').user,
    authUser: checks.find((item) => item.name === 'auth').user,
    adminUser: checks.find((item) => item.name === 'admin').user,
    connections: checks,
  };
}

/**
 * Gracefully close all three PostgreSQL pools.
 */
export async function closeDatabasePools() {
  const results = await Promise.allSettled([
    pool.end(),
    authPool.end(),
    adminPool.end(),
  ]);

  const failures = results.filter(
    (result) => result.status === 'rejected'
  );

  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((failure) => failure.reason),
      'One or more PostgreSQL pools failed to close cleanly.'
    );
  }
}

/**
 * Fetch all courses for public display.
 */
export async function getCourses() {
  const result = await pool.query(`
    SELECT
      id,
      category,
      name,
      duration,
      eligibility,
      syllabus,
      career_options,
      highlights,
      outcomes,
      who_can_enroll,
      curriculum
    FROM courses
    ORDER BY
      CASE category
        WHEN 'aesthetics' THEN 1
        WHEN 'trichology' THEN 2
        WHEN 'clinical_aesthetics' THEN 3
        ELSE 4
      END,
      name;
  `);

  return result.rows;
}

/**
 * Fetch one course by ID.
 */
export async function getCourseById(id) {
  const result = await pool.query(
    `
      SELECT
        id,
        category,
        name,
        duration,
        eligibility,
        syllabus,
        career_options,
        highlights,
        outcomes,
        who_can_enroll,
        curriculum
      FROM courses
      WHERE id = $1
      LIMIT 1;
    `,
    [id]
  );

  return result.rows[0] || null;
}
