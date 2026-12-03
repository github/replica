// Migration folders renamed in #466 without content changes, with Prisma's migration.sql checksum.
export const reorderedMigrations = [
  {
    from: "20261112170000_end_all_hub_sessions",
    to: "20261112170050_end_all_hub_sessions",
    checksum: "1f6920058d53dc1c04537fae55b1f695a3bd8473c1c424de9a8d6deec56135ac",
  },
  {
    from: "20261202120000_github_scoping_activation",
    to: "20261201160000_github_scoping_activation",
    checksum: "33a3e67d205b3e5ad672988d90e464fe6bdcce22795dfc15a6f2c3aa0836b5d9",
  },
  {
    from: "20261202120000_local_build_pipeline",
    to: "20261201160500_local_build_pipeline",
    checksum: "57d8bd01562c31399d62190b69d4c4581a685bc076cdaf45e90a2a1aa2a86508",
  },
  {
    from: "20261203120000_local_build_sharing",
    to: "20261201161000_local_build_sharing",
    checksum: "a42fc78fc009f238f34693bd78b4e6af46b71a18462286fd105987e73d36656b",
  },
  {
    from: "20261203130000_local_build_leases",
    to: "20261201161500_local_build_leases",
    checksum: "4306cf67a27a24d85d6f3e9e2b6efa10d635a61015d2ec38b783d52a826fa3ef",
  },
  {
    from: "20261203131000_add_user_welcome_preference",
    to: "20261201162000_add_user_welcome_preference",
    checksum: "b7aec968c4f813f519f729a8b3c1ea7a097c2662b741b4448a08878e7e8572e6",
  },
  {
    from: "20261203132000_repository_security_audit",
    to: "20261201162500_repository_security_audit",
    checksum: "c0c440e32e75056a79be7b9c7eb5e22e4f779102abf6de00bcb07d320d5d6827",
  },
  {
    from: "20261203133000_repository_analytics",
    to: "20261201163000_repository_analytics",
    checksum: "eb5839fbd32c732dab671941dd68d6a59d3a7c523157477aa077908a4061fde2",
  },
  {
    from: "20261203133100_analytics_destination_authorization",
    to: "20261201163500_analytics_destination_authorization",
    checksum: "7acc218119b912708f2bd6fb2b1fec387df7bb2d242c9fc570986b86710fae09",
  },
  {
    from: "20261203140000_decision_model_control_plane",
    to: "20261201164000_decision_model_control_plane",
    checksum: "10c965acf490d990da2b7d5eac4f1cf91f02020bc80e3d7c87f0d252f77e5317",
  },
  {
    from: "20261203140000_learning_review_activity_snapshots",
    to: "20261201164500_learning_review_activity_snapshots",
    checksum: "b3868252cbe5039238549658ed088482221d32db758b4bc897dd4a90e457a3ca",
  },
  {
    from: "20261203140000_review_collaboration",
    to: "20261201165000_review_collaboration",
    checksum: "1f377f5e6329aa540beb968c555d2ac52e1b5fd80c239f9b232f9a84ec135fef",
  },
  {
    from: "20261203150000_decision_model_ux_contracts",
    to: "20261201165500_decision_model_ux_contracts",
    checksum: "de426e809871964e0c10d88daa4fc87174ca2cb9cf6912e9e9db2853e2b96402",
  },
  {
    from: "20261203150000_hosted_build_sharing",
    to: "20261201170000_hosted_build_sharing",
    checksum: "748eab3962939e251c20130a996a9f53c142e73ee9e60fa1c7d4db5ee455cb1c",
  },
  {
    from: "20261204120000_repository_access_levels",
    to: "20261201170500_repository_access_levels",
    checksum: "1885679d319212be3c13ebde4b91552e66f921f28e0bb65b93f68a46e18df0ea",
  },
  {
    from: "20261204120500_canvas_connections",
    to: "20261201171000_canvas_connections",
    checksum: "cbe11e92fff9dca821c3fc90ba2808c0e4bfc3b131a963ffe8182b6f217f3245",
  },
  {
    from: "20261204130000_decision_runtime_deletions",
    to: "20261201171500_decision_runtime_deletions",
    checksum: "e48974a89cc0c77d6b75f27ba7af2c2ca5657ef363c85b544e1bc9a1a937938b",
  },
  {
    from: "20261210120000_github_workflow_builds",
    to: "20261201172000_github_workflow_builds",
    checksum: "93250df5784cde8c28b995bc13cc3570f60414fabeb8c58bfbde4e5953d83932",
  },
  {
    from: "20261215120000_github_webhook_recovery",
    to: "20261201172500_github_webhook_recovery",
    checksum: "642c1135c8408e2812826f7d7edc5523bc339817d95c0cc67d7eb16861751560",
  },
  {
    from: "20261216120000_github_branch_identity",
    to: "20261201173000_github_branch_identity",
    checksum: "901becef6aaceeebd2055948d62b7735f2360e5b63405d64c8c7596aaed15a46",
  },
  {
    from: "20261217120000_github_recovery_ordering",
    to: "20261201173500_github_recovery_ordering",
    checksum: "905e175d8aae216996c9300f44a61eae4da73a82a7720bba31103ea3a81ab72b",
  },
  {
    from: "20261218120000_github_build_run_completions",
    to: "20261201174000_github_build_run_completions",
    checksum: "3fda20ec0af45899fa3730f3df22d06d5d39548234b3d0ea5116a97519ee80c2",
  },
  {
    from: "20261219120000_decision_agent_evaluations",
    to: "20261201174500_decision_agent_evaluations",
    checksum: "16fc247a6ed2837a3803c5cad5f2d445e8aca852df2cfa530638da3d988c37c6",
  },
  {
    from: "20261220120000_learning_decision_actions",
    to: "20261201175000_learning_decision_actions",
    checksum: "fb01916914d339a3cc4087aaa17babdcaa9d34277535f35ba77038e9ca7119af",
  },
  {
    from: "20261220120000_private_preview_access",
    to: "20261201175500_private_preview_access",
    checksum: "199a484b924de748311359738c2aac43e43b8b9241937299b02004a58c220cbc",
  },
  {
    from: "20261220130000_private_preview_access_identity",
    to: "20261201180000_private_preview_access_identity",
    checksum: "03a0f923894a42ecf86326811e9b88aa96935eb47262fb533171327259df5bb5",
  },
  {
    from: "20261220140000_private_preview_publication",
    to: "20261201180500_private_preview_publication",
    checksum: "fb310d59fbdced75361b8eee117cedb63ff359e8bc3449d2c8f8096aa6b7d0ed",
  },
  {
    from: "20261220150000_inbox_unread_lookup",
    to: "20261201181000_inbox_unread_lookup",
    checksum: "667a7c4064f2c59a1cc14749585ebb9055707c9fd7cd31ac83fff8320c856a14",
  },
  {
    from: "20261220160000_add_decision_review_snapshot",
    to: "20261201181500_add_decision_review_snapshot",
    checksum: "655c46f37ed61cf42a20248d06919c8c27b157d78a169c29796e6d1c335803b9",
  },
  {
    from: "20261220170000_pin_learning_decision_store",
    to: "20261201182000_pin_learning_decision_store",
    checksum: "e333744bb0af50d93d6c2d792855f43f2960bfc532f09cc41744ed4d6cb03951",
  },
  {
    from: "20261221120000_public_share_exports",
    to: "20261201182500_public_share_exports",
    checksum: "4b63ae6a57e3d3c15e948900e70aa689c6d0c2a7a36e7155a7da1763593d4ddc",
  },
  {
    from: "20261223170000_agent_connections",
    to: "20261201183000_agent_connections",
    checksum: "97140d0e5940967e7d90ea4f0b27bd5f2970ac392a69eea099d114acfe4a5449",
  },
  {
    from: "20261223171000_pick_and_polish_note_receipts",
    to: "20261201183500_pick_and_polish_note_receipts",
    checksum: "bd0ada7a81537e2224d54c7e5bfdf4de8ec6953b746b17dc513c6c7a44ff0e96",
  },
  {
    from: "20261223172000_learning_run_sources",
    to: "20261201184000_learning_run_sources",
    checksum: "cee7753cb006c012165f14781f000881aa18ac5581eed80f7aff5a3749ef0864",
  },
  {
    from: "20261224120000_repository_learning_settings",
    to: "20261201184500_repository_learning_settings",
    checksum: "121c425b00afd97de3374a505303de51d5bd7da10b08aedfc81dc9bbc7b3a4f9",
  },
  {
    from: "20261224130000_learning_activity_days",
    to: "20261201185000_learning_activity_days",
    checksum: "7f4f5e27a3c6c8f667b9a7b2d57613d215b65f8b1f5f7500fdae2e2bc0e144a4",
  },
  {
    from: "20261224140000_learning_shares",
    to: "20261201185500_learning_shares",
    checksum: "4f7b7322502b41b2fbbed7333432a1b10ec3a03c21dc52ff456e363c4100decf",
  },
  {
    from: "20261224170000_evaluation_settings",
    to: "20261201190000_evaluation_settings",
    checksum: "fc7341410b011020ad76a314f6d7036341a6375cb65feacea58b71d78cc1917a",
  },
  {
    from: "20261225090000_learning_evaluation_runs",
    to: "20261201190500_learning_evaluation_runs",
    checksum: "672e0ff39844818669cb242823383eaeb8a96eb488082fc6d9d6fb0b29abf933",
  },
  {
    from: "20261226090000_reviewer_verified_scores",
    to: "20261201191000_reviewer_verified_scores",
    checksum: "a4662900d42733d46d7cb9a6dcab29cc777d99b6dbd8c71e7e783c78d0ceefd1",
  },
  {
    from: "20261227090000_learning_update_runs",
    to: "20261201191500_learning_update_runs",
    checksum: "48dd5873e923dc34325a4cce08f0c8cab02808a23d9fc75a764e3333ed1e6959",
  },
  {
    from: "20261228090000_learning_update_decisions",
    to: "20261201192000_learning_update_decisions",
    checksum: "3b060e58f35dcca6b817e829a916b0dee9d6f8b0d5f0aa70553af835467809d7",
  },
  {
    from: "20261229090000_learning_review_feedback",
    to: "20261202163000_learning_review_feedback",
    checksum: "c55308bbed93004f68f453342af05efe957c878d35dcc2632e55345daf055c2d",
  },
] as const
