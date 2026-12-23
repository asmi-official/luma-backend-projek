import { Router } from "express";
import { authenticate } from "../../middlewares/authenticate";
import { requireMenu } from "../../middlewares/require-menu";
import {
  createKaryawan,
  deleteKaryawan,
  getAllKaryawans,
  getKaryawanById,
  resetKaryawanPassword,
  toggleKaryawanActive,
  updateKaryawan,
} from "./controller";

const router = Router();

router.use(authenticate);
router.use(requireMenu({ read: ["Karyawan", "Cabang"], write: ["Karyawan"] }));

router.get("/", getAllKaryawans);
router.post("/", createKaryawan);
router.get("/:id", getKaryawanById);
router.put("/:id", updateKaryawan);
router.patch("/:id/toggle-active", toggleKaryawanActive);
router.patch("/:id/reset-password", resetKaryawanPassword);
router.delete("/:id", deleteKaryawan);

export default router;
