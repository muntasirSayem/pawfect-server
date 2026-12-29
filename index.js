require("dotenv").config();

const express = require("express");

const cors = require("cors");

const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const { createRemoteJWKSet, jwtVerify } = require("jose-cjs");

const app = express();
app.use(cors());
app.use(express.json())
const port = process.env.PORT;

const uri = process.env.MONGODB_URI;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

// JWT Authentication
const JWKS = createRemoteJWKSet(
    new URL("https://pawfect-snowy.vercel.app/api/auth/jwks")
);

const verifyToken = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader) {
            return res.status(401).json({ message: "Unauthorized" });
        }
        const token = authHeader.split(" ")[1];

        if (!token) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        const { payload } = await jwtVerify(token, JWKS);

        req.user = payload;

        next();

    } catch (error) {
        return res.status(401).json({ message: error });
    }
}


async function run() {
    try {
        await client.connect();
        const db = client.db("pawfect");
        const petsCollection = db.collection("pets");
        const adoptionRequestsCollection = db.collection("adoptionRequests");
        const wishlistCollection = db.collection("wishlist");
        await client.db("admin").command({ ping: 1 });

        // add a new pet
        app.post("/all-pets", verifyToken, async (req, res) => {
            const pet = req.body;

            const existingPet = await petsCollection.findOne({
                petName: { $regex: `^${pet.petName}$`, $options: "i" },
                ownerEmail: pet.ownerEmail,
            });

            if (existingPet) {
                return res.status(409).send({
                    message: "You have already added this pet!",
                });
            }

            pet.status = "Available";

            const result = await petsCollection.insertOne(pet);
            res.send(result);

        });
        // Get all pets with search, species filter and sorting
        app.get("/all-pets", async (req, res) => {
            const { search, species, sort } = req.query;

            // MongoDB filter
            const filter = {};

            // Search pets by name
            if (search) {
                filter.petName = {
                    $regex: search,
                    $options: "i",
                };
            }

            // Filter pets by species
            if (species) {
                filter.species = {
                    $in: species.split(","),
                };
            }

            // Sorting options
            let sortOption = {};

            if (sort === "name-asc") {
                sortOption = { petName: 1 };
            } else if (sort === "name-desc") {
                sortOption = { petName: -1 };
            } else if (sort === "fee-low") {
                sortOption = { adoptionFee: 1 };
            } else if (sort === "fee-high") {
                sortOption = { adoptionFee: -1 };
            } else {
                sortOption = { _id: -1 };
            }

            const result = await petsCollection
                .find(filter)
                .sort(sortOption)
                .toArray();

            res.send(result);
        });
        // get pet details by id
        app.get("/all-pets/:id", async (req, res) => {
            const id = req.params.id;
            const pet = await petsCollection.findOne({ _id: new ObjectId(id) });
            res.send(pet);
        });
        // Get pets for Featured Pets section
        app.get("/featured-pets", async (req, res) => {
            const result = await petsCollection
                .find()
                .sort({ _id: -1 })
                .limit(6)
                .toArray();

            res.send(result);
        });

        // get pets by owner email - My Listings
        app.get("/all-pets/user/:email", verifyToken, async (req, res) => {
            const email = req.params.email;

            const result = await petsCollection
                .find({ ownerEmail: email })
                .toArray();

            res.send(result);
        });

        // get adoption requests by pet id - Requests for one pet
        app.get("/adoption-requests/pet/:petId", verifyToken, async (req, res) => {
            const petId = req.params.petId;

            const result = await adoptionRequestsCollection
                .find({ petId })
                .toArray();

            res.send(result);
        });
        // Update adoption request status (Approve / Reject)
        app.patch("/adoption-requests/:id", verifyToken, async (req, res) => {
            const id = req.params.id;
            const { status } = req.body;

            const request = await adoptionRequestsCollection.findOne({
                _id: new ObjectId(id),
            });

            if (!request) {
                return res.status(404).send({ message: "Request not found" });
            }

            if (status === "Approved") {
                const alreadyApproved = await adoptionRequestsCollection.findOne({
                    petId: request.petId,
                    status: "Approved",
                    _id: { $ne: new ObjectId(id) },
                });

                if (alreadyApproved) {
                    return res.status(400).send({
                        message: "Another request has already been approved",
                    });
                }

                await adoptionRequestsCollection.updateMany(
                    {
                        petId: request.petId,
                        _id: { $ne: new ObjectId(id) },
                        status: { $in: ["Pending", null] },
                    },
                    { $set: { status: "Rejected" } }
                );

                await petsCollection.updateOne(
                    { _id: new ObjectId(request.petId) },
                    { $set: { status: "Adopted" } }
                );
            }

            const result = await adoptionRequestsCollection.updateOne(
                {
                    _id: new ObjectId(id),
                    status: { $in: ["Pending", null] },
                },
                { $set: { status } }
            );

            res.send(result);
        });

        // get adoption requests by userId - My Requests
        app.get("/adoption-requests/user/:userId", verifyToken, async (req, res) => {
            const userId = req.params.userId;

            const result = await adoptionRequestsCollection
                .find({ userId })
                .toArray();

            res.send(result);
        });

        // add adoption request
        app.post("/adoption-requests", verifyToken, async (req, res) => {
            const requestData = req.body;

            const pet = await petsCollection.findOne({
                _id: new ObjectId(requestData.petId),
            });

            if (pet.ownerEmail === requestData.email) {
                return res.status(403).send({
                    message: "Pet owners cannot submit adoption requests for their own pets!",
                });
            }

            const existingRequest = await adoptionRequestsCollection.findOne({
                email: requestData.email,
                petId: requestData.petId,
            });

            if (existingRequest) {
                return res.status(409).send({
                    message: "You have already requested this pet!",
                });
            }

            const result = await adoptionRequestsCollection.insertOne(requestData);
            res.send(result);
        });

        // Update pet details
        app.patch("/all-pets/:id", verifyToken, async (req, res) => {
            const id = req.params.id;
            const updatedPet = req.body;

            const result = await petsCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: updatedPet }
            );

            res.send(result);
        });

        // Delete a pet
        app.delete("/all-pets/:id", verifyToken, async (req, res) => {
            const id = req.params.id;

            const result = await petsCollection.deleteOne({
                _id: new ObjectId(id),
            });

            res.send(result);
        });


        // cancel adoption request
        app.delete("/adoption-requests/:id", verifyToken, async (req, res) => {
            const id = req.params.id;

            const result = await adoptionRequestsCollection.deleteOne({
                _id: new ObjectId(id),
            });

            res.send(result);
        });

        // Add pet to wishlist
        app.post("/wishlist", verifyToken, async (req, res) => {
            const { petId } = req.body;
            const userId = req.user.id;

            const existingWishlist = await wishlistCollection.findOne({
                userId,
                petId,
            });

            if (existingWishlist) {
                return res.status(409).json({
                    message: "Pet already exists in wishlist",
                });
            }

            const pet = await petsCollection.findOne({
                _id: new ObjectId(petId),
            });

            if (!pet) {
                return res.status(404).json({
                    message: "Pet not found",
                });
            }

            if (pet.status === "Adopted") {
                return res.status(403).json({
                    message: "This pet is already adopted.",
                });
            }

            if (pet.ownerEmail === req.user.email) {
                return res.status(403).json({
                    message: "Pet owners cannot add their own pets to wishlist!",
                });
            }

            const result = await wishlistCollection.insertOne({
                userId,
                petId,
                pet,
                createdAt: new Date(),
            });

            res.status(201).json(result);
        });

        // Remove pet from wishlist
        app.delete("/wishlist/:petId", verifyToken, async (req, res) => {
            const { petId } = req.params;
            const userId = req.user.id;

            const result = await wishlistCollection.deleteOne({
                userId,
                petId,
            });

            res.send(result);
        });

        // Get logged-in user's wishlist
        app.get("/wishlist", verifyToken, async (req, res) => {
            const userId = req.user.id;

            const result = await wishlistCollection
                .find({ userId })
                .toArray();

            res.send(result);
        });

        app.listen(port, () => {
            console.log(`Server running on port ${port}`);
        });


    } finally {
        // console.log(error);
    }
}

run().catch(console.dir);