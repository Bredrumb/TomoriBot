const NovelAI = require('@ibaraki-douji/novelai').default;
const nai = new NovelAI();

const memoryLimit = 50; // Number of messages retained
const fs = require('fs');
//const consoleLog = require('../ready/consoleLog');


module.exports = async (client, message) => {
    
    let active = true;
    let gachaActive = true;

    if (!active) return;

    if(message.content.startsWith("=refresh")||message.content.startsWith("=reset")){
      message.reply("*My AI has been refreshed successfully!*");
      return;
    }

    let newCount = -1;
    
    if(gachaActive) {
    if(message.channel.id === process.env.GENERAL_ID && !message.author.bot) {
        const data = JSON.parse(fs.readFileSync('memory.json'));
        newCount = data.convoCount
        if(newCount === 50) newCount = 0;
        const newData = { convoCount: newCount+1 };
        const newJsonData = JSON.stringify(newData);
        fs.writeFileSync('memory.json', newJsonData);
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
    if(((referenceMessage?.author.bot || message.channel.id === process.env.GARDEN_ID || message.content.includes("ローゼミ")||message.content.includes("ロゼミ")||message.content.includes("ロセミ")||/\bRosemi\b/i.test(message.content)) && message.channel.id !== process.env.COMMANDS_ID && !message.author.bot && !message.content.startsWith('!') && !message.content.startsWith(':')) || (newCount === 0 && message.channel.id === process.env.GENERAL_ID) ) {
        
        
        await message.channel.sendTyping();
        // TIME BLOCK

        const monthNames = ["January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
        ];
        var date = new Date()
        var weekday = getDayOfWeek(date)
        var day = date.getDate()
        var year = date.getFullYear()
        var month = monthNames[date.getMonth()]
        var mid = 'AM';
        var hour = date.getHours();
        var minutes = date.getMinutes()

        if(hour === 0) hour = 12;
        else if(hour === 12) {
            mid = 'PM'
        }
        else if(hour > 12) {
            hour = hour%12;
            mid = 'PM'
        }
        var currentTime = `${month} ${day}, ${year} | ${hour}:${minutes} ${mid} | ${weekday}`

        let checkCount = 0;
        let prevMessages = await message.channel.messages.fetch({
            limit: memoryLimit
        });
        
        var channelname = message.channel.name
        //var user = "Random server member"
        var user = message.author.username;
        if(!initialIsCapital(message.author.username)) user = capitalizeFirstLetter(message.author.username);

        let context = `[Time: ${currentTime}. Channel: ${channelname}. You are a friendly chat assistant.]\n`;

        let injection = 
        `[You are a friendly chat assistant.]\n`+
        `[Respond to the conversation in this channel.]\n`+
        `${user}: Hello!\n`+
        `Rosemi: Hi! What would you like to talk about?\n`+
        `${user}: What can you do?\n`+
        `Rosemi: I can help with questions or suggest ideas.\n`+
        `${user}: Tell me about yourself.\n`+
        `Rosemi: I am a chat assistant.\n`+
        `${user}: Suggest a group activity.\n`+
        `Rosemi: We could play a word game. Everyone adds one word to a story.\n`+
        `${user}: How do we start?\n`+
        `Rosemi: Pick a theme together and take turns.\n`+
        context+
        "***\n";
        
                       
                        let chatinput = injection;
        

        prevMessages.reverse();
        prevMessages.forEach((msg)=>{
            checkCount++;

            if (msg.content.startsWith('!')|| msg.content.startsWith('<')||msg.content.startsWith('`')||!msg.content||msg.content.startsWith('*')||msg.content.startsWith('=')||msg.content.startsWith('#')) return;
            if (msg.author.id !== client.user.id && msg.author.bot) return;

            var usercontent = msg.content;

            if(!initialIsCapital(usercontent)) usercontent = capitalizeFirstLetter(usercontent);
            usercontent = addPeriod(usercontent)
            var usernem = msg.author.username;
            if(!initialIsCapital(msg.author.username)) usernem = capitalizeFirstLetter(msg.author.username);
            chatinput += `${usernem}: ${usercontent}\n`
            //if(checkCount === 45) chatinput += injection;
            if (msg.content.startsWith("=refresh")||msg.content.startsWith("=reset")) chatinput = injection;

        })
        chatinput += `Rosemi:`

        console.log(chatinput)

        nai.user.login(`${process.env.NOVEL_MAIL}`, `${("#"+process.env.NOVEL_PASSWORD)}`).then(async () => {
            const options = 
            {
                input : chatinput,
                model : 'kayra-v1',
                parameters: {
                    use_string: false,
                    temperature: 1.35,
                    max_length: 150,
                    min_length: 1,
                    tail_free_sampling: 0.915,
                    repetition_penalty: 2.8,
                    repetition_penalty_range: 2048,
                    repetition_penalty_slope: 0.02,
                    repetition_penalty_frequency: 0.02,
                    repetition_penalty_presence: 0,
                    repetition_penalty_whitelist: [
                      [
                        49256, 49264, 49231, 49230, 49287,    85, 49255, 49399,
                        49262,   336,   333,   432,   363,   468,   492,   745,
                          401,   426,   623,   794,  1096,  2919,  2072,  7379,
                         1259,  2110,   620,   526,   487, 16562,   603,   805,
                          761,  2681,   942,  8917,   653,  3513,   506,  5301,
                          562,  5010,   614, 10942,   539,  2976,   462,  5189,
                          567,  2032,   123,   124,   125,   126,   127,   128,
                          129,   130,   131,   132,   588,   803,  1040, 49209,
                            4,     5,     6,     7,     8,     9,    10,    11,
                           12
                      ]
                    ],
                    top_a: 0.1,
                    top_p: 0.85,
                    top_k: 15,
                    typical_p: null,
                    mirostat_lr: null,
                    mirostat_tau: null,
                    cfg_scale: 1,
                    cfg_uc: '',
                    phrase_rep_pen: 'aggressive',
                    stop_sequences: [ [ 85, 6684, 49287 ] ],
                    bad_words_ids: [
                      [ 3 ],     [ 49356 ],
                      [ 1431 ],  [ 31715 ],
                      [ 34387 ], [ 20765 ],
                      [ 30702 ], [ 10691 ],
                      [ 49333 ], [ 1266 ],
                      [ 19438 ], [ 43145 ],
                      [ 26523 ], [ 41471 ],
                      [ 2936 ],  [ 85, 85 ],
                      [ 49332 ], [ 7286 ],
                      [ 1115 ]
                    ],
                    logit_bias_exp: [
                      {
                        sequence: [ 23 ],
                        bias: -0.08,
                        ensure_sequence_finish: false,
                        generate_once: false
                      },
                      {
                        sequence: [ 21 ],
                        bias: -0.08,
                        ensure_sequence_finish: false,
                        generate_once: false
                      }
                    ],
                    generate_until_sentence: true,
                    use_cache: false,
                    return_full_text: false,
                    prefix: 'vanilla',
                    order: [ 2, 3, 0, 4, 1 ]
                  }
            }
            const reply = await nai.stories.generate(options);
            var replies = reply.split("\n");

            console.log("\n\nRosemi: "+reply)

            const genCH = client.channels.cache.get(process.env.GENERAL_ID)
            //message.reply(firstreply[0]);
            //genCH.send(firstreply[0]);
            for (let i = 0; i < replies.length; i++) {
              if (i===0) message.channel.send(replies[i]);
              else if (replies[i].includes("Rosemi:")) {
                message.channel.send(replies[i].slice(8));
              }
              else return;
            }

            //message.channel.send(firstreply[0]);
        });
    }    }catch(err){
        console.log(err)
    }
    };



    // Helper functions
    function initialIsCapital( word ){
        return word[0] !== word[0].toLowerCase();
      }
      function capitalizeFirstLetter(string) {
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