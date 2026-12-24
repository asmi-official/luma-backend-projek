// isian dari luar, belum tentu string
export interface RequestCodeInput {
  email?: unknown;
}

export interface CheckCodeInput extends RequestCodeInput {
  code?: unknown;
}

export interface ResetPasswordInput extends CheckCodeInput {
  password?: unknown;
}
