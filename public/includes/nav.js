document.body.addEventListener("processedIncludes", async () => {
    const [gameState, username] = await Promise.all([getGameState(), getLoggedInUser()]);

    if(gameState == "registration"){
        document.querySelector("nav ul li.nav-element-game").remove();
    }
    if (gameState == "registration" || username == null) {
        document.querySelector("nav ul li.nav-element-chat").remove();
    }

    let reg = /^\/([a-z-]+)(\.html)?$/;
    let currentPage = location.pathname.match(reg)[1];
    document.querySelector(`nav ul li.nav-element-${currentPage}`).classList.add("selected");
});