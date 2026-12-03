import { Router } from "express";
import userRoute from "../services/users/route";
import documentRoute from "../services/documents/route";
import flexParamRoute from "../services/flex-params/route";
import companyRoute from "../services/company/router";
import roleMenuPermissionRoute from "../services/role-menu-permissions/route";
import paymentMethodRoute from "../services/payment-methods/router";
import productRoute from "../services/products/route";
import paymentGatewayRoute from "../services/payment-gateway/route";
import promoRoute from "../services/promos/route";
import cabangRoute from "../services/company/router-cabang";
import karyawanRoute from "../services/karyawan/router";
import inventoryRoute from "../services/inventory/router";
import purchaseRoute from "../services/purchases/router";
import aiConnectorRoute from "../services/ai-connector/route";
import marketingSocialAccountRoute from "../services/marketing-social-accounts/router";

const router = Router();

router.use("/users", userRoute);
router.use("/documents", documentRoute);
router.use("/flex-params", flexParamRoute);
router.use("/companies", companyRoute);
router.use("/role-menu-permissions", roleMenuPermissionRoute);
router.use("/payment-methods", paymentMethodRoute);
router.use("/products", productRoute);
router.use("/payment-gateway", paymentGatewayRoute);
router.use("/promos", promoRoute);
router.use("/cabangs", cabangRoute);
router.use("/karyawan", karyawanRoute);
router.use("/inventories", inventoryRoute);
router.use("/purchases", purchaseRoute);
router.use("/ai-connector", aiConnectorRoute);
router.use("/marketing-social-accounts", marketingSocialAccountRoute);

export default router;
