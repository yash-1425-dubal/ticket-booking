jest.mock('../../config/env', () => ({ PARSE_BASE_URL: 'https://scraper.example' }));
jest.mock('../../config/prisma', () => ({
  scraperCache: {
    findUnique: jest.fn(),
    delete: jest.fn(),
    upsert: jest.fn(),
    deleteMany: jest.fn(),
  },
}));
jest.mock('../../config/systemConfig', () => ({
  getConfig: jest.fn().mockResolvedValue('test-api-key'),
}));

const prisma = require('../../config/prisma');
const scraperService = require('./scraper.service');
const originalFetch = global.fetch;

afterEach(() => {
  jest.clearAllMocks();
  global.fetch = originalFetch;
});

describe('scraper movie details', () => {
  test('uses the cached listing when the provider returns an error payload', async () => {
    const listingItem = {
      event_code: 'etu935qm1k',
      event_name: 'Final Hour Pune',
    };
    prisma.scraperCache.findUnique.mockImplementation(async ({ where }) => {
      const { type } = where.city_type;
      if (type === 'movie-details:etu935qm1k') {
        return { id: 'stale-details', data: { status: 'error' } };
      }
      if (type === 'events') {
        return {
          id: 'pune-events',
          data: { results: [listingItem] },
          expiresAt: new Date(Date.now() + 60_000),
        };
      }
      return null;
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'error', message: 'API returned 503' }),
    });

    await expect(scraperService.getMovieDetails('Pune', 'etu935qm1k')).resolves.toEqual(listingItem);

    expect(prisma.scraperCache.delete).toHaveBeenCalledWith({ where: { id: 'stale-details' } });
    expect(prisma.scraperCache.upsert).not.toHaveBeenCalled();
  });

  test('returns an explicit gateway error when details and cached listing data are unavailable', async () => {
    prisma.scraperCache.findUnique.mockResolvedValue(null);
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });

    await expect(scraperService.getMovieDetails('Pune', 'missing-event'))
      .rejects.toMatchObject({ statusCode: 502 });
    expect(prisma.scraperCache.upsert).not.toHaveBeenCalled();
  });

  test('caches successful provider details', async () => {
    const details = { event_code: 'movie-1', title: 'Movie One' };
    prisma.scraperCache.findUnique.mockResolvedValue(null);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => details,
    });

    await expect(scraperService.getMovieDetails('Pune', 'movie-1')).resolves.toEqual(details);
    expect(prisma.scraperCache.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ data: details, type: 'movie-details:movie-1' }),
    }));
  });
});
