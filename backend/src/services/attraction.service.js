const Attraction = require('../models/Attraction');
const ApiError = require('../utils/ApiError');
const groupService = require('./group.service');
const messageService = require('./message.service');
const notificationService = require('./notification.service');

// Other people as every member may see them (Rishi's privacy brief, Dec 2026):
// name and photo, never their email or phone number.
const USER_FIELDS = 'name avatar';
const POPULATE = [{ path: 'addedBy', select: USER_FIELDS }];

const listAttractions = async (groupId, userId) => {
  await groupService.getGroupForMember(groupId, userId);
  return Attraction.find({ group: groupId }).populate(POPULATE).sort({ createdAt: 1 });
};

const createAttraction = async (userId, groupId, payload) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  groupService.assertTripGroup(group, 'Only trip groups have attractions.');
  if (payload.placeId && (await Attraction.exists({ group: groupId, placeId: payload.placeId }))) {
    throw new ApiError(409, "That place is already in the group's attractions.", {
      code: 'PLACE_ALREADY_ADDED',
    });
  }

  const attraction = await Attraction.create({
    group: groupId,
    name: payload.name,
    category: payload.category,
    rating: payload.rating ?? null,
    distanceKm: payload.distanceKm ?? null,
    emoji: payload.emoji,
    placeId: payload.placeId ?? null,
    addedBy: userId,
  });

  await attraction.populate(POPULATE);

  const adder = group.members.find((m) => m._id.equals(userId))?.name ?? 'A member';
  // A card in the chat that opens this attraction in the Attractions tab.
  await messageService.postActivity({
    groupId,
    senderId: userId,
    type: 'attraction',
    text: attraction.name,
    attraction: attraction._id,
  });

  await notificationService.notifyGroup({
    groupId,
    actorId: userId,
    type: 'attraction',
    title: 'Attraction Added',
    body: `${adder} added ${attraction.name} to attractions.`,
  });

  return attraction;
};

const getAttractionForMember = async (attractionId, userId) => {
  const attraction = await Attraction.findById(attractionId).populate(POPULATE);
  if (!attraction) throw ApiError.notFound('Attraction not found');
  await groupService.getGroupForMember(attraction.group, userId);
  return attraction;
};

// Bookmark / un-bookmark for the current user.
const toggleSave = async (attractionId, userId) => {
  const attraction = await getAttractionForMember(attractionId, userId);
  const saved = attraction.savedBy.some((id) => id.equals(userId));
  if (saved) {
    attraction.savedBy = attraction.savedBy.filter((id) => !id.equals(userId));
  } else {
    attraction.savedBy.push(userId);
  }
  await attraction.save();
  return attraction;
};

const updateAttraction = async (attractionId, userId, payload) => {
  const attraction = await getAttractionForMember(attractionId, userId);
  for (const field of ['name', 'category', 'rating', 'distanceKm', 'emoji']) {
    if (payload[field] !== undefined) attraction[field] = payload[field];
  }
  await attraction.save();
  return attraction;
};

const deleteAttraction = async (attractionId, userId) => {
  const attraction = await getAttractionForMember(attractionId, userId);
  if (!attraction.addedBy._id.equals(userId)) {
    throw ApiError.forbidden('Only the member who added this attraction can delete it');
  }
  await messageService.deleteForEntity('attraction', attraction._id);
  await attraction.deleteOne();
};

module.exports = {
  listAttractions,
  createAttraction,
  getAttractionForMember,
  toggleSave,
  updateAttraction,
  deleteAttraction,
};
