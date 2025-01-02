"use strict";
const { GoogleGenerativeAI, VertexAI } = require("@google/generative-ai");
const { config } = require("dotenv");
const memoryLimit = 80; // Number of messages retained
const gachaTrigger = 50; // Number of messages until Rosemi talks by herself
const filterStrength = 'NEGLIBLE'; // Level of filter strength
const googleModel = "gemini-1.5-pro-latest"; // Google model to use
const maxTokens = 450; // Maximum tokens to generate
const fs = require('fs');
//const consoleLog = require('../ready/consoleLog');
module.exports = async (client, message) => {
    let active = true;
    let gachaActive = true;
    if (!active)
        return;
    if (message.content.startsWith("=refresh") || message.content.startsWith("=reset")) {
        message.reply("*My AI has been refreshed successfully!*");
        return;
    }
    let newCount = -1;
    if (gachaActive) {
        if (message.channel.id === process.env.GENERAL_ID && !message.author.bot) {
            const data = JSON.parse(fs.readFileSync('resources/gacha.json'));
            newCount = data.convoCount;
            if (newCount === gachaTrigger)
                newCount = 0;
            const newData = { convoCount: newCount + 1 };
            const newJsonData = JSON.stringify(newData);
            fs.writeFileSync('resources/gacha.json', newJsonData);
        }
    }
    //let { channel, message_reference: reply } = message
    //const repliedTo = await channel.messages.fetch(reply.id);
    // /\bRosemi\b/i.test(message.content))
    let referenceMessage;
    if (message.reference?.messageId) {
        // The message is a reply to another message
        referenceMessage = await message.channel.messages.cache.get(message.reference.messageId);
    }
    try {
        if (((referenceMessage?.author.bot || message.channel.id === process.env.GARDEN_ID || message.content.toLowerCase().includes("mods") || message.content.includes("ローゼミ") || message.content.includes("ロゼミ") || message.content.includes("ロセミ") || /\bRosemi\b/i.test(message.content)) && message.channel.id !== process.env.COMMANDS_ID && !message.author.bot && !message.content.startsWith('!') && !message.content.startsWith(':')) || (newCount === 0 && message.channel.id === process.env.GENERAL_ID)) {
            const genAI = new GoogleGenerativeAI(process.env.GEMINI_KEY);
            const model = genAI.getGenerativeModel({ model: googleModel });
            const safetySettings = [
                { category: 'HARASSMENT', level: filterStrength },
                { category: 'HATE_SPEECH', level: filterStrength },
                { category: 'SEXUALLY_EXPLICIT', level: filterStrength },
                { category: 'DANGEROUS_CONTENT', level: filterStrength },
                { category: 'CIVIC_INTEGRITY', level: filterStrength }
            ];
            await message.channel.sendTyping();
            // TIME BLOCK
            const monthNames = ["January", "February", "March", "April", "May", "June",
                "July", "August", "September", "October", "November", "December"
            ];
            var date = new Date();
            var weekday = getDayOfWeek(date);
            var day = date.getDate();
            var year = date.getFullYear();
            var month = monthNames[date.getMonth()];
            var mid = 'AM';
            var hour = date.getHours();
            var minutes = date.getMinutes();
            if (hour === 0)
                hour = 12;
            else if (hour === 12) {
                mid = 'PM';
            }
            else if (hour > 12) {
                hour = hour % 12;
                mid = 'PM';
            }
            var currentTime = `${month} ${day}, ${year} | ${hour}:${minutes} ${mid} | ${weekday}`;
            let checkCount = 0;
            let prevMessages = await message.channel.messages.fetch({
                limit: memoryLimit
            });
            var channelname = message.channel.name;
            //var user = "Random server member"
            var user = message.author.username;
            if (!initialIsCapital(message.author.username))
                user = capitalizeFirstLetter(message.author.username);
            let context = `[Time: ${currentTime}. Channel: ${channelname}. You are a friendly chat assistant.]\n`;
            const sysStart = `<|im_start|>system\n`;
            const userStart = `<|im_start|>user\n`;
            const botStart = `<|im_start|>assistant\n`;
            const mlEnd = `<|im_end|>\n`;
            let injection = sysStart +
                context +
                `[You are a friendly chat assistant.]\n` +
                `[Respond to the conversation in this channel.]\n` +
                mlEnd +
                userStart +
                `${user}: Hello!\n` +
                mlEnd +
                botStart +
                `Rosemi: Hi! What would you like to talk about?\n` +
                mlEnd +
                userStart +
                `${user}: What can you do?\n` +
                mlEnd +
                botStart +
                `Rosemi: I can help with questions or suggest ideas.\n` +
                mlEnd +
                userStart +
                `${user}: Tell me about yourself.\n` +
                mlEnd +
                botStart +
                `Rosemi: I am a chat assistant.\n` +
                mlEnd +
                userStart +
                `${user}: Suggest a group activity.\n` +
                mlEnd +
                botStart +
                `Rosemi: We could play a word game. Everyone adds one word to a story.\n` +
                mlEnd +
                userStart +
                `${user}: How do we start?\n` +
                mlEnd +
                botStart +
                `Rosemi: Pick a theme together and take turns.\n` +
                mlEnd;
            let chatinput = injection;
            prevMessages.reverse();
            prevMessages.forEach((msg) => {
                checkCount++;
                if (msg.content.startsWith('!') || msg.content.startsWith('<') || msg.content.startsWith('||') || msg.content.length <= 0)
                    return;
                if (msg.author.id !== client.user.id && msg.author.bot)
                    return;
                var usercontent = msg.content;
                if (!initialIsCapital(usercontent))
                    usercontent = capitalizeFirstLetter(usercontent);
                usercontent = addPeriod(usercontent);
                var usernem = msg.author.username;
                if (!initialIsCapital(msg.author.username))
                    usernem = capitalizeFirstLetter(msg.author.username);
                chatinput += `${userStart}${usernem}: ${usercontent}\n${mlEnd}`;
                if (msg.content.startsWith("=refresh") || msg.content.startsWith("=reset"))
                    chatinput = injection;
                //if(checkCount === 45) chatinput += injection;
            });
            chatinput += `${botStart}Rosemi: `;
            console.log(chatinput);
            const reply = await model.generateContent([chatinput], { safetySettings });
            console.log(`\n\n` + reply.response.text());
            // Message Splitter overcome 2k character limit
            var nSplitMessage = reply.response.text().split("\n");
            var chunkedMessage = [];
            var chunkIndex = 0;
            var tempMessage = "";
            //let charaThreshold = 0;
            nSplitMessage.forEach((msg) => {
                if (tempMessage.length >= 1500) { // If message is close to going over the 2k character threshold
                    chunkedMessage[chunkIndex] = tempMessage;
                    tempMessage = "";
                    //charaThreshold = 0;
                    chunkIndex++;
                }
                else // Add message to temporary message
                    tempMessage += msg + "\n";
            });
            if (tempMessage.length > 0)
                chunkedMessage[chunkIndex] = tempMessage;
            if (chunkedMessage.length === 0)
                chunkedMessage[0] = tempMessage;
            chunkedMessage.forEach((msg) => {
                if (msg.length > 5)
                    message.channel.send(trimROSE(trimMEND(msg)));
                //message.channel.send(trimROSE(trimMEND(msg)));
            });
            //message.channel.send(trimROSE(trimMEND(reply.response.text())));
            //message.reply(firstreply[0]);
            //genCH.send(firstreply[0]);
        }
    }
    catch (err) {
        message.channel.send("||(｡>﹏<｡) Looks like Gemini blocked my generation response as it may have violated Google safety measures... have a flower instead! :rose:||");
        console.log(err);
    }
};
// Helper functions
function initialIsCapital(word) {
    var hasLetter = /[a-zA-Z]/.test(word);
    if (!hasLetter) {
        return word;
    }
    else
        return word[0] !== word[0].toLowerCase();
}
function capitalizeFirstLetter(string) {
    var hasLetter = /[a-zA-Z]/.test(string);
    if (!hasLetter) {
        return string;
    }
    else
        return string.charAt(0).toUpperCase() + string.slice(1);
}
function addPeriod(sentence) {
    // check if the sentence is a string and not empty
    if (typeof sentence === "string" && sentence.length > 0) {
        // get the last character of the sentence
        if (!!!sentence.match(/[.,:!?]$/)) {
            sentence = sentence + ".";
        }
    }
    // return the modified sentence or an empty string
    return sentence;
}
function getDayOfWeek(date) {
    const dayOfWeek = new Date(date).getDay();
    return isNaN(dayOfWeek) ? null :
        ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dayOfWeek];
}
function trimMEND(text) {
    if (text.endsWith("<|im_end|>")) {
        return text.slice(0, -10);
    }
    else if (text.endsWith("<|im_end|>\n")) {
        return text.slice(0, -12);
    }
    return text;
}
function trimROSE(text) {
    if (text.startsWith("Rosemi:")) {
        return text.slice(7);
    }
    return text;
}
