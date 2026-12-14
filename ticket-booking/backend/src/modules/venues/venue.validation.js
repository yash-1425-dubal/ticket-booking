const { z } = require('zod');

const venueFields = z.object({
  name: z.string().min(2).max(200),
  address: z.string().min(2).max(500),
  city: z.string().min(2).max(100),
  totalRows: z.number().int().min(1).max(100),
  seatsPerRow: z.number().int().min(1).max(50),
  premiumRows: z.number().int().min(0).max(100).default(3),
  standardRows: z.number().int().min(0).max(100).default(3),
});

const createVenueSchema = venueFields.refine((venue) => venue.premiumRows + venue.standardRows <= venue.totalRows, {
  message: 'Premium and standard row counts cannot exceed total rows',
  path: ['standardRows'],
});

const updateVenueSchema = venueFields.partial();

module.exports = { createVenueSchema, updateVenueSchema };
