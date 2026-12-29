# Auctra testing and benchmarks

Start local MongoDB as a replica set and local Redis before running automated tests. Run the commands below from `backend`. The test runner uses isolated databases on loopback and does not load your application’s `.env`.

```bash
npm test
npm run postman
node --test tests/phase12.test.js
npm run postman -- 12
npm run test:media
MEDIA_TEST_VIEWERS=25 npm run test:media
```

The Phase 12 integration tests start two real API processes. They exercise shared sessions, cross-instance broadcasts, category updates, and MongoDB recovery while a local proxy interrupts the Redis connection. The browser test uses simulated camera and microphone devices in Chrome to verify WebRTC separately.

If all four Phase 12 cases report the same setup error, run `node --test tests/phase12.test.js` by itself. The harness brings up one API at a time. It allows up to two minutes per child to open its HTTP port, followed by a separate readiness check for local MongoDB and Redis. The error identifies which stage failed.

## Run the load test

```bash
npm run benchmark
BENCH_CLIENTS=1000 BENCH_ROOMS=50 npm run benchmark
```

The harness only connects to local services. It seeds a fresh test database, starts two API instances, and removes the fixtures on exit. It exercises concurrent socket connections, joining and leaving rooms, chat in a hot room, concurrent bids, HTTP reads and reconnects. It checks the stored bid IDs against acknowledged writes and waits for the auction worker to create exactly one winning order.

The report gives p50, p95 and p99 latency in milliseconds, per-operation throughput across the timed run, unexpected errors, and expected bid competition rejections. CPU represents the two API processes, where 100% is one CPU core. RSS is their combined resident memory. Loopback bandwidth includes all local services and other loopback traffic during the sample. Benchmarks are local measurements and can vary with available resources.

## Phase 12 results

The full suite passed 87 backend cases and 283 Newman assertions in 31 collections, including 4 Phase 12 backend cases and 8 Phase 12 API assertions.

The signalling runs used an AMD Ryzen 5 3550H laptop with eight logical CPUs and 5.16 GiB of RAM, Ubuntu 26.04.1 LTS, Linux 7.0.0-48-generic and Node.js 22.22.1. Both API processes, the load generator, a single-node MongoDB 8.0.17 replica set and Redis 8.12.2 ran on the same host. Test data was local and synthetic.

| Connections / rooms | Operation | Samples | Ops/s across run | Errors | p50 ms | p95 ms | p99 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 / 10 | Socket connect or reconnect | 150 | 18.30 | 0 | 278.29 | 459.70 | 488.63 |
| 100 / 10 | Room join | 200 | 24.40 | 0 | 220.65 | 471.24 | 481.48 |
| 100 / 10 | Chat acknowledgement | 50 | 6.10 | 0 | 394.41 | 509.66 | 572.41 |
| 100 / 10 | Live auctions API read | 100 | 12.20 | 0 | 138.54 | 379.59 | 392.84 |
| 100 / 10 | Bid acknowledgement | 120 | 14.64 | 0 | 111.42 | 161.92 | 175.78 |
| 100 / 10 | Room leave | 100 | 12.20 | 0 | 11.43 | 17.40 | 17.64 |
| 1,000 / 50 | Socket connect or reconnect | 1,050 | 24.09 | 0 | 183.33 | 333.95 | 366.12 |
| 1,000 / 50 | Room join | 1,100 | 25.23 | 0 | 358.99 | 707.85 | 949.80 |
| 1,000 / 50 | Chat acknowledgement | 50 | 1.15 | 0 | 256.09 | 333.37 | 349.75 |
| 1,000 / 50 | Live auctions API read | 1,000 | 22.94 | 0 | 260.09 | 539.33 | 716.63 |
| 1,000 / 50 | Bid acknowledgement | 120 | 2.75 | 0 | 255.89 | 995.45 | 2030.05 |
| 1,000 / 50 | Room leave | 1,000 | 22.94 | 0 | 66.24 | 168.41 | 214.76 |

| Connections / rooms | Run duration | Auction recovery | API CPU | API RSS at peak connections / end | Loopback receive |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 / 10 | 8.20 s | 1.99 s | 157.6% | 350.5 / 390.8 MiB | 8.96 Mbps |
| 1,000 / 50 | 43.59 s | 2.43 s | 137.1% | 350.9 / 387.8 MiB | 11.38 Mbps |

Each signalling run recorded 10 accepted bids and 110 expected rejections from deliberate contention, with a 0% unexpected error rate. Every acknowledged commit was present in MongoDB. Each run produced exactly one winning order. The 1,000-connection run met the five-second recovery target. Its live-auction read p95 was 539.33 ms against the 250 ms goal, and its bid acknowledgement p95 was 995.45 ms against the 300 ms goal.

The separate Chrome WebRTC run passed with one broadcaster and 25 concurrent viewers on one API instance. Every viewer received live video and audio, all viewers continued advancing video frames once the full audience was present, and MongoDB recorded a peak of 25. The browser test case took 149.47 seconds including browser setup, viewer joins, and the media interaction checks. The signalling benchmark and WebRTC test ran separately.
