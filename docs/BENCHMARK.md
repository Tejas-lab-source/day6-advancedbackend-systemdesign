# Benchmark: OFFSET and cursor

These numbers are from a real run, inside Docker on a 4-CPU Linux cloud machine.
Your laptop will show different numbers. Run it yourself:

```bash
docker compose exec app node src/scripts/benchmark.ts
```

The code is in `backend/src/scripts/benchmark.ts`. It uses the same SQL builder as the API.
The script checks that both methods return the same 20 jobs, or it stops.
The times in the table are measured in Node.js, so they include sending the result back.

What to look at in the plans below:

- **OFFSET on the deep page** reads all 50,000 jobs (`Seq Scan`), sorts them on disk
  (`external merge`), and throws away 49,979 of them. It touches 3,057 memory pages of 8 kB.
- **Cursor** goes straight to the right place in the index (`Index Cond`) and reads 20 jobs.
  It touches 22 pages.
- **Cursor without the index** reads the whole table again. The cursor idea and the index
  belong together.

Machine: Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs. PostgreSQL 18.7. Node.js v26.15.1.
Table: 50000 simulated jobs. Page size 20. Median of 100 runs, warm cache.

| Jobs skipped | OFFSET | Cursor |
|---:|---:|---:|
| 0 | 0.32 ms | 0.32 ms |
| 1000 | 0.57 ms | 0.33 ms |
| 10000 | 2.78 ms | 0.33 ms |
| 25000 | 6.47 ms | 0.33 ms |
| 49979 | 30.84 ms | 0.47 ms |

### OFFSET 49979

```text
Limit  (cost=11003.86..11003.91 rows=20 width=131) (actual time=36.706..36.771 rows=20.00 loops=1)
  Buffers: shared hit=3057, temp read=893 written=896
  ->  Sort  (cost=10878.91..11003.91 rows=50000 width=131) (actual time=29.083..35.236 rows=49999.00 loops=1)
        Sort Key: posted_at DESC, id DESC
        Sort Method: external merge  Disk: 7144kB
        Buffers: shared hit=3057, temp read=893 written=896
        ->  Seq Scan on jobs  (cost=0.00..3557.00 rows=50000 width=131) (actual time=0.006..9.668 rows=50000.00 loops=1)
              Buffers: shared hit=3057
Planning Time: 0.060 ms
Execution Time: 37.268 ms
```

### Cursor at the same place

```text
Limit  (cost=0.29..83.60 rows=20 width=131) (actual time=0.014..0.032 rows=20.00 loops=1)
  Buffers: shared hit=22
  ->  Index Scan using jobs_newest_idx on jobs  (cost=0.29..112.76 rows=27 width=131) (actual time=0.014..0.030 rows=20.00 loops=1)
        Index Cond: (ROW(posted_at, id) < ROW('2026-09-29 21:58:00+00'::timestamp with time zone, 25636))
        Index Searches: 1
        Buffers: shared hit=22
Planning:
  Buffers: shared hit=3
Planning Time: 0.112 ms
Execution Time: 0.050 ms
```

### Cursor in the middle, with the index

```text
Limit  (cost=0.29..10.85 rows=20 width=131) (actual time=0.015..0.029 rows=20.00 loops=1)
  Buffers: shared hit=22
  ->  Index Scan using jobs_newest_idx on jobs  (cost=0.29..13210.00 rows=25013 width=131) (actual time=0.014..0.027 rows=20.00 loops=1)
        Index Cond: (ROW(posted_at, id) < ROW('2026-11-13 06:03:00+00'::timestamp with time zone, 13051))
        Index Searches: 1
        Buffers: shared hit=22
Planning Time: 0.060 ms
Execution Time: 0.048 ms
```

### Cursor in the middle, without the index

```text
Limit  (cost=4472.59..4472.64 rows=20 width=131) (actual time=13.585..13.588 rows=20.00 loops=1)
  Buffers: shared hit=3057
  ->  Sort  (cost=4472.59..4535.12 rows=25013 width=131) (actual time=13.584..13.586 rows=20.00 loops=1)
        Sort Key: posted_at DESC, id DESC
        Sort Method: top-N heapsort  Memory: 32kB
        Buffers: shared hit=3057
        ->  Seq Scan on jobs  (cost=0.00..3807.00 rows=25013 width=131) (actual time=0.008..9.131 rows=25000.00 loops=1)
              Filter: (ROW(posted_at, id) < ROW('2026-11-13 06:03:00+00'::timestamp with time zone, 13051))
              Rows Removed by Filter: 25000
              Buffers: shared hit=3057
Planning:
  Buffers: shared hit=7
Planning Time: 0.071 ms
Execution Time: 13.609 ms
```
