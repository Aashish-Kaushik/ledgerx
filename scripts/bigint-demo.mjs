import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const { rows: [row] } = await client.query(`
  SELECT 9007199254740993::bigint AS big,
         pg_typeof(SUM(x))        AS sum_type
  FROM (VALUES (1::bigint), (2::bigint)) AS v(x)
`);

console.log('raw from driver :', row.big, `(${typeof row.big})`);
console.log('as Number       :', Number(row.big));
console.log('as BigInt       :', BigInt(row.big));
console.log('SUM(bigint) type:', row.sum_type);

await client.end();