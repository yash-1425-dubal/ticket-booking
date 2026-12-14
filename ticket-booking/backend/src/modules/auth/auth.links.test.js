const { buildResetPasswordUrl } = require('./auth.links');

describe('buildResetPasswordUrl', () => {
  test('targets the frontend dynamic reset route', () => {
    expect(buildResetPasswordUrl('https://tickets.example/', 'reset-token'))
      .toBe('https://tickets.example/reset-password/reset-token');
  });
});
