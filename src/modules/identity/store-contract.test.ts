import { createMemoryIdentityStore } from "./memory-store";
import { runStoreContract } from "./test-kit";

runStoreContract("درون‌حافظه", () => createMemoryIdentityStore());
