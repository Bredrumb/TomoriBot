import learn from "./commands/learn";
import voice from "./commands/voice";
import choices from "./commands/choices";
import stPreset from "./commands/st-preset";
import stPresets from "./commands/st-presets";
import tool from "./commands/tool";
import status from "./commands/status";
import data from "./commands/data";
import persona from "./commands/persona";
import help from "./commands/help";
import legal from "./commands/legal";
import novelai from "./commands/novelai";
import impersonate from "./commands/impersonate";
import conditioning from "./commands/conditioning";
import reward from "./commands/reward";
import punish from "./commands/punish";
import support from "./commands/support";
import troubleshoot from "./commands/troubleshoot";
import contribute from "./commands/contribute";
import donate from "./commands/donate";
import nsfw from "./commands/nsfw";
import copy from "./commands/copy";
import config from "./commands/config";
import optionalKey from "./commands/optional-key";
import server from "./commands/server";
import personal from "./commands/personal";
import scheduledTask from "./commands/scheduled-task";
import nudgeStudio from "./commands/nudge-studio";
import memory from "./commands/memory";
import teach from "./commands/teach";
import forget from "./commands/forget";
import generate from "./commands/generate";
import booru from "./commands/booru";
import model from "./commands/model";
import overrides from "./commands/overrides";
import mcps from "./commands/mcps";
import capabilities from "./commands/capabilities";
import provider from "./commands/provider";
import subscribe from "./commands/subscribe";
import subscription from "./commands/subscription";
import update from "./commands/update";
import stats from "./commands/stats";
import ping from "./commands/ping";
import roll from "./commands/roll";
import comment from "./commands/comment";
import kill from "./commands/kill";
import refresh from "./commands/refresh";
import expressions from "./commands/expressions";
import matrix from "./commands/matrix";
import respond from "./commands/respond";
import skill from "./commands/skill";
import skills from "./commands/skills";
import shared from "./commands/shared";
import nuke from "./commands/nuke";
import setup from "./commands/setup";
import compact from "./commands/compact";
import context from "./commands/context";
import moderation from "./commands/moderation";
import quota from "./commands/quota";
import providers from "./commands/providers";
import memories from "./commands/memories";
import reset from "./commands/reset";
import transfer from "./commands/transfer";
import exportCommands from "./commands/export";
import importCommands from "./commands/import";

export default {
  commands: {
    ...reset,
    ...transfer,
    ...exportCommands,
    ...importCommands,
    ...memories,
    ...providers,
    ...quota,
    ...moderation,
    ...learn,
    ...choices,
    ...stPreset,
    ...stPresets,
    ...tool,
    ...status,
    ...data,
    ...persona,
    ...help,
    ...legal,
    ...novelai,
    ...impersonate,
    ...conditioning,
    ...reward,
    ...punish,
    ...support,
    ...troubleshoot,
    ...contribute,
    ...donate,
    ...nsfw,
    ...copy,
    ...config,
    ...optionalKey,
    ...server,
    ...personal,
    ...scheduledTask,
    ...nudgeStudio,
    ...memory,
    ...teach,
    ...forget,
    ...generate,
    ...booru,
    ...model,
    ...overrides,
    ...mcps,
    ...capabilities,
    ...provider,
    ...subscribe,
    ...subscription,
    ...update,
    ...stats,
    ...ping,
    ...roll,
    ...comment,
    ...kill,
    ...refresh,
    ...expressions,
    ...matrix,
    ...respond,
    ...skill,
    ...skills,
    ...shared,
    ...nuke,
    ...setup,
    ...compact,
    ...context,
    ...voice,
  },
};
