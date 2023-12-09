const { Configuration, OpenAIApi} = require('openai');

//Start OpenAI
const configuration = new Configuration({
    apiKey: process.env.OPEN_API_KEY,
})
const openai = new OpenAIApi(configuration);
const memoryLimit = 10; // Number of messages retained
const fs = require('fs');

module.exports = async (client, message) => {
    let active = false;
    let newCount = -1;
    if(message.channel.id === process.env.GENERAL_ID && !message.author.bot) {
        /*
        const data = fs.readFileSync("sd.json");
        const jsonData = JSON.parse(data);
        message.reply(jsonData);*/
        // Reading a JSON file
        const data = JSON.parse(fs.readFileSync('memory.json'));
        newCount = data.convoCount
        if(newCount === 20) newCount = 0;
        const newData = { convoCount: newCount+1 };
        const newJsonData = JSON.stringify(newData);
        fs.writeFileSync('memory.json', newJsonData);
        
    }

    if (!active) return;
    try {
    if(((message.channel.id === process.env.GARDEN_ID || message.content.includes("ローゼミ")||/\brosemi\b/i.test(message.content)) && message.channel.id !== process.env.COMMANDS_ID && !message.author.bot && !message.content.startsWith('!') && !message.content.startsWith(':')) || newCount === 0) {

        await message.channel.sendTyping();
        let checkCount = 0;
        let prevMessages = await message.channel.messages.fetch({
            limit: memoryLimit
        });
    
        let conversationLog = [ ];
    
        prevMessages.reverse();
        prevMessages.forEach((msg)=>{
            checkCount++;
            if (msg.content.startsWith('!')|| msg.content.startsWith('<:')) return;
            if (msg.author.id === '235148962103951360') return; // Ignore Carl Bot
            // if (msg.author.id !== client.user.id && msg.author.bot) return; Makes Rosemi ignore Bots, except itself
            // if (msg.author.id !== message.author.id) return; Makes Rosemi not remember others' responses
            
            // Rosemi Persona
            if(checkCount >= memoryLimit ) {
                conversationLog.push({
                    role: "system",
                    content: "You are a friendly chat assistant. Respond to the conversation in this channel.",
                })
            }

            conversationLog.push({
                role: 'user',
                content: msg.content,
            })
        })
        
    
        const result = await openai.createChatCompletion({
            model: 'gpt-3.5-turbo',
            messages: conversationLog,
    
        })
    
        if(result.data.choices[0].message.content.length >= 1999) {
            message.reply('Sorry, but what you requested is too long for me oWo.');
            
            return;}

        // Rosemi Reply
        else message.reply(result.data.choices[0].message);

    }    }catch(err){
        
    }

    };
