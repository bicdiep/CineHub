import test from 'node:test';
import assert from 'node:assert/strict';
import type { CatalogRepository, MovieDetailsRow, ShowtimeRow } from './catalog.repository.js';
import { CatalogService, safeHttpUrl } from './catalog.service.js';
import { CatalogError } from './catalog.types.js';

const NOW = new Date('2026-11-18T03:00:00Z');

const movie: MovieDetailsRow = {
  id: '7',
  title: 'Dune',
  duration_min: 165,
  release_date: '2026-11-13',
  poster_path: null,
  genres: ['Hành Động'],
  is_released: true,
  synopsis: 'Sa mạc.',
  trailer_url: 'https://www.youtube.com/watch?v=abc',
};

function fakeRepo(overrides: Partial<CatalogRepository> = {}) {
  const calls: unknown[][] = [];
  const repo: CatalogRepository = {
    async listMovies(...args) {
      calls.push(args);
      return { rows: [movie], total: 1 };
    },
    async searchMovies(...args) {
      calls.push(args);
      return { rows: [movie], total: 1 };
    },
    async listGenres() {
      return [{ id: '1', name: 'Hành Động' }];
    },
    async findPublishedMovie(id) {
      return id === '7' ? movie : null;
    },
    async listUpcomingShowtimes() {
      return [];
    },
    ...overrides,
  };
  return { repo, calls };
}

test('listMovies applies defaults and maps rows to the API shape', async () => {
  const { repo, calls } = fakeRepo();
  const page = await new CatalogService(repo, () => NOW).listMovies({});
  assert.deepEqual(calls[0], ['NOW_SHOWING', 12, 0, NOW]);
  assert.deepEqual(page, {
    data: [
      {
        id: '7',
        title: 'Dune',
        durationMin: 165,
        releaseDate: '2026-11-13',
        posterUrl: null,
        genres: ['Hành Động'],
        group: 'NOW_SHOWING',
      },
    ],
    meta: { page: 1, pageSize: 12, total: 1 },
  });
});

test('listMovies converts page to offset for Coming Soon', async () => {
  const { repo, calls } = fakeRepo();
  await new CatalogService(repo, () => NOW).listMovies({
    group: 'COMING_SOON',
    page: '3',
    pageSize: '5',
  });
  assert.deepEqual(calls[0], ['COMING_SOON', 5, 10, NOW]);
});

test('listMovies rejects an unknown group or an oversized page', async () => {
  const service = new CatalogService(fakeRepo().repo, () => NOW);
  for (const query of [{ group: 'ALL' }, { pageSize: '500' }, { page: '0' }]) {
    await assert.rejects(service.listMovies(query), (e: unknown) => {
      assert.ok(e instanceof CatalogError);
      assert.equal(e.status, 400);
      return true;
    });
  }
});

test('getMovie returns details, 404 for a missing id and 400 for a malformed one (UC06 A1)', async () => {
  const service = new CatalogService(fakeRepo().repo, () => NOW);
  const details = await service.getMovie('7');
  assert.equal(details.synopsis, 'Sa mạc.');
  assert.equal(details.trailerUrl, 'https://www.youtube.com/watch?v=abc');
  await assert.rejects(service.getMovie('8'), (e: unknown) => {
    assert.ok(e instanceof CatalogError);
    assert.equal(e.code, 'MOVIE_NOT_FOUND');
    return true;
  });
  for (const id of ['abc', '0', '1; DROP TABLE movies']) {
    await assert.rejects(service.getMovie(id), (e: unknown) => {
      assert.ok(e instanceof CatalogError);
      assert.equal(e.status, 400);
      assert.equal(e.code, 'VALIDATION_FAILED');
      return true;
    });
  }
});

test('poster and trailer links never expose non-http schemes', async () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('not a url'), null);
  const { repo } = fakeRepo({
    async findPublishedMovie() {
      return { ...movie, poster_path: '//evil.example/x.png', trailer_url: 'javascript:alert(1)' };
    },
  });
  const details = await new CatalogService(repo, () => NOW).getMovie('7');
  assert.equal(details.posterUrl, null);
  assert.equal(details.trailerUrl, null);
});

test('listShowtimes maps rows and requires a published movie', async () => {
  const row: ShowtimeRow = {
    id: '42',
    start_time: new Date('2026-11-19T07:00:00Z'),
    local_date: '2026-11-19',
    local_time: '14:00',
    room_id: '1',
    room_name: 'Demo R1',
    screen_type: '2D',
    available_seats: '15',
    prices: [{ seatType: 'STANDARD', price: 90000 }],
  };
  let asOfSeen: Date | null = null;
  const { repo } = fakeRepo({
    async listUpcomingShowtimes(_id, asOf) {
      asOfSeen = asOf;
      return [row];
    },
  });
  const service = new CatalogService(repo, () => NOW);
  assert.deepEqual(await service.listShowtimes('7'), [
    {
      id: '42',
      startTime: '2026-11-19T07:00:00.000Z',
      date: '2026-11-19',
      time: '14:00',
      room: { id: '1', name: 'Demo R1', screenType: '2D' },
      availableSeats: 15,
      prices: [{ seatType: 'STANDARD', price: 90000 }],
    },
  ]);
  assert.equal(asOfSeen, NOW);
  await assert.rejects(service.listShowtimes('8'), CatalogError);
});

test('searchMovies passes trimmed filters to the repository and blanks mean no filter', async () => {
  const { repo, calls } = fakeRepo();
  const service = new CatalogService(repo, () => NOW);
  const page = await service.searchMovies({
    q: '  dune ',
    genre: '3',
    status: 'COMING_SOON',
    date: '2026-11-20',
    page: '2',
    pageSize: '5',
  });
  assert.deepEqual(calls[0], [
    { q: 'dune', genreIds: ['3'], status: 'COMING_SOON', date: '2026-11-20' },
    5,
    5,
    NOW,
  ]);
  assert.deepEqual(page.meta, { page: 2, pageSize: 5, total: 1 });
  assert.equal(page.data[0]?.id, '7');

  await service.searchMovies({ q: '', genre: '', status: '', date: '' });
  assert.deepEqual(calls[1], [
    { q: undefined, genreIds: undefined, status: undefined, date: undefined },
    12,
    0,
    NOW,
  ]);
});

test('searchMovies accepts several genres, ignoring repeats (UC05)', async () => {
  const { repo, calls } = fakeRepo();
  const service = new CatalogService(repo, () => NOW);
  await service.searchMovies({ genre: '2,5,2' });
  assert.deepEqual((calls[0]![0] as { genreIds?: string[] }).genreIds, ['2', '5']);
});

test('searchMovies rejects invalid criteria without querying (UC05 A2)', async () => {
  const { repo, calls } = fakeRepo();
  const service = new CatalogService(repo, () => NOW); // 2026-11-18 10:00 in Ho Chi Minh City
  for (const bad of [
    { date: '2026-11-17' }, // in the past
    { date: '2026-02-30' }, // not a real day
    { date: 'tomorrow' },
    { genre: 'abc' },
    { genre: '0' },
    { genre: '1,,2' },
    { genre: '1,abc' },
    { genre: '1,2,3,4,5,6,7,8,9,10,11' }, // more than 10
    { status: 'ALL' },
    { q: 'x'.repeat(101) },
    { page: '0' },
  ]) {
    await assert.rejects(
      service.searchMovies(bad),
      (e) => e instanceof CatalogError && e.status === 400,
    );
  }
  assert.equal(calls.length, 0);
  await service.searchMovies({ date: '2026-11-18' }); // today is allowed
  assert.equal(calls.length, 1);
});

test('searchMovies uses the cinema-local day for "today"', async () => {
  const { repo } = fakeRepo();
  // 18:00 UTC on 17/11 is already 18/11 in Ho Chi Minh City.
  const service = new CatalogService(repo, () => new Date('2026-11-17T18:00:00Z'));
  await assert.rejects(service.searchMovies({ date: '2026-11-17' }), CatalogError);
  await service.searchMovies({ date: '2026-11-18' });
});

test('listGenres returns the repository genres', async () => {
  const { repo } = fakeRepo();
  assert.deepEqual(await new CatalogService(repo, () => NOW).listGenres(), [
    { id: '1', name: 'Hành Động' },
  ]);
});
